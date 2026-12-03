// The lobby: pick a callsign (guest or account), mode, room and weapons, then deploy.
// Everything shown comes from the backend when it is reachable (weapon list, leaderboard) and from
// the bundled shared data when it is not, so the screen never stays empty.
import {
  ARSENAL as BUNDLED_ARSENAL, SLOT_RULES as BUNDLED_RULES, LOADOUT_SLOTS,
  sanitizeLoadout, isAllowedForSlot
} from '../shared/arsenal.js';
import { DIFFICULTIES, TEAM_NAME_MAX, TEAM_SIZE_DEFAULT, sameTeamName, sanitizeRoomSettings } from '../shared/teams.js';
import { el, setChildren, storage } from '../util.js';
import {
  NAME_SUGGESTIONS, ROOM_ERROR, ROOM_RE, SIZE_CHOICES, describeRoom, groupChoices, inviteLink, nameRules, planMatch,
  usableTeam
} from './matchPlan.js';

export const SESSION_KEY = 'bop.session.v1';
const PREFS_KEY = 'bop.lobby.v1';
const CALLSIGN_RE = /^[A-Za-z0-9_.-]{2,18}$/;

const LOOKUP_DEBOUNCE_MS = 450; // wait for the player to stop typing the room code
const POLL_MS = 7000;           // how often the open room is looked at again while the lobby is showing
const POLL_BUSY_MS = 20000;
const DIFFICULTY_LABELS = { easy: 'Easy', normal: 'Normal', hard: 'Hard' };

const SLOT_LABELS = { primary: 'Primary weapon', secondary: 'Sidearm', launcher: 'Launcher' };
const MODES = [
  { id: 'TDM', label: 'Team Deathmatch', hint: 'Two groups fight for the score limit. Give your border a name and pick a group.' },
  { id: 'FFA', label: 'Free For All', hint: 'Every soldier for themselves. First to the kill limit wins.' }
];

/** Segmented buttons ("Easy | Normal | Hard"). Rebuilt only when something about them changed, so a tap is never lost. */
function renderSeg(doc, node, options, value, onPick) {
  const sig = JSON.stringify([options.map((o) => [o.value, o.label, !!o.disabled]), value]);
  if (node._sig === sig) return;
  node._sig = sig;
  node.replaceChildren(...options.map((o) => el(doc, 'button', {
    type: 'button',
    class: `seg-btn${o.value === value ? ' on' : ''}`,
    text: o.label,
    disabled: o.disabled ? true : null,
    'aria-pressed': o.value === value ? 'true' : 'false',
    dataset: { value: String(o.value) },
    onclick: () => onPick(o.value)
  })));
}

export class Lobby {
  /**
   * roomLookup  optional: (roomId, signal) => Promise<{ status, info }>, asks the game server what is in a room
   *             (see net/roomInfo.js). Without it the lobby simply never shows room details.
   */
  constructor({
    doc, root, api, isTouch = false, onDeploy, onGesture = () => {}, onOpenSettings = () => {}, onFullscreen = null,
    roomLookup = null, win = globalThis.window ?? null, timers = null
  }) {
    this.doc = doc;
    this.root = root;
    this.api = api;
    this.win = win;
    this.isTouch = isTouch;
    this.onDeploy = onDeploy;
    this.onGesture = onGesture; // runs inside the tap on DEPLOY: the only moment a browser allows sound / full screen
    this.onOpenSettings = onOpenSettings;
    this.onFullscreen = onFullscreen;
    this.roomLookup = roomLookup;
    this.timers = timers ?? {
      set: (fn, ms) => globalThis.setTimeout(fn, ms),
      clear: (id) => globalThis.clearTimeout(id)
    };

    this.session = null;
    this.tab = 'guest'; // guest | login | register
    this.busy = false;
    this.arsenal = BUNDLED_ARSENAL;
    this.slotRules = BUNDLED_RULES;
    this.prefs = {
      callsign: '', mode: 'TDM', room: 'public', loadout: {},
      play: 'room', teamSize: TEAM_SIZE_DEFAULT, bots: true, difficulty: 'normal', myName: '', enemyName: '',
      ...(storage.get(PREFS_KEY, {}) || {})
    };
    this.loadout = sanitizeLoadout(this.prefs.loadout);

    // what the player picked for the match
    const settings = sanitizeRoomSettings({ teamSize: this.prefs.teamSize, bots: this.prefs.bots, difficulty: this.prefs.difficulty });
    this.play = this.prefs.play === 'solo' ? 'solo' : 'room'; // 'solo' = private match against bots, 'room' = a room code
    this.team = 'auto';                                         // auto | bharat | opfor
    this.size = settings.teamSize;
    this.bots = settings.bots;
    this.difficulty = settings.difficulty;
    this.creating = true;                                       // will this player set the room up? (nobody is there yet)

    // what the game server said about the room in the box
    this.lookup = { status: 'idle', info: null, roomId: '' };
    this.lookupSeq = 0;
    this.lookupAbort = null;
    this.lookupTimer = null;
    this.build();
  }

  // ------------------------------------------------------------------ session
  loadSession() {
    const s = storage.get(SESSION_KEY, null);
    return s && typeof s.token === 'string' && typeof s.callsign === 'string' ? s : null;
  }

  saveSession(session) {
    this.session = session;
    storage.set(SESSION_KEY, session);
    this.renderAccount();
  }

  clearSession() {
    this.session = null;
    storage.remove(SESSION_KEY);
    this.renderAccount();
  }

  /** Called on start-up: remember who was signed in, and check the token is still good. */
  async restore() {
    const saved = this.loadSession();
    if (!saved) return;
    this.session = saved;
    this.renderAccount();
    try {
      const { user } = await this.api.me(saved.token);
      this.saveSession({ ...saved, callsign: user.callsign, guest: !!user.guest });
      if (!user.guest && user.loadout) this.setLoadout(user.loadout);
    } catch (err) {
      // only a definite "your token is no good" signs the player out; a network problem does not
      if (err.status === 401) {
        this.clearSession();
        this.setNotice('Your session expired. Please sign in again.');
      }
    }
  }

  // ------------------------------------------------------------------ data
  async loadArsenal() {
    try {
      const data = await this.api.arsenal();
      if (data?.weapons && data?.slotRules) {
        this.arsenal = data.weapons;
        this.slotRules = data.slotRules;
        this.loadout = sanitizeLoadout(this.loadout);
        this.renderLoadout();
      }
      this.setOnline(true);
    } catch {
      this.setOnline(false); // the bundled copy is identical, so the lobby still works
    }
  }

  async loadLeaderboard() {
    this.boardBody.replaceChildren(el(this.doc, 'div', { class: 'muted', text: 'Loading...' }));
    try {
      const { leaderboard, recentMatches } = await this.api.leaderboard();
      this.renderBoard(leaderboard ?? [], recentMatches ?? []);
      this.setOnline(true);
    } catch (err) {
      this.boardBody.replaceChildren(el(this.doc, 'div', { class: 'muted', text: err.message || 'Leaderboard unavailable.' }));
      this.setOnline(false);
    }
  }

  setOnline(on) {
    this.onlineChip.textContent = on ? 'Server online' : 'Server offline';
    this.onlineChip.classList.toggle('on', on);
    this.onlineChip.classList.toggle('off', !on);
  }

  // ------------------------------------------------------------------ building
  build() {
    const h = (tag, props, ...kids) => el(this.doc, tag, props, ...kids);

    this.onlineChip = h('span', { class: 'chip', id: 'online-chip', text: 'Connecting...' });
    const header = h('header', { class: 'lobby-head' },
      h('div', { class: 'tricolor' }, h('i'), h('i'), h('i')),
      h('h1', { text: 'INDIAN BORDER OPS' }),
      h('div', { class: 'sub', text: 'HIMALAYAN LAC · 3D MULTIPLAYER FPS' }),
      this.onlineChip);

    this.notice = h('div', { class: 'notice hidden', id: 'lobby-notice', role: 'status' });
    this.error = h('div', { class: 'error hidden', id: 'lobby-error', role: 'alert' });

    // --- account card
    this.accountBody = h('div', { class: 'account-body' });
    const accountCard = h('section', { class: 'card' }, h('h2', { text: 'Soldier' }), this.accountBody);

    // --- match card
    this.modeSelect = h('select', { id: 'mode', 'aria-label': 'Game mode' },
      ...MODES.map((m) => h('option', { value: m.id, text: m.label })));
    this.modeSelect.value = MODES.some((m) => m.id === this.prefs.mode) ? this.prefs.mode : 'TDM';
    this.modeHint = h('div', { class: 'hint' });
    this.modeSelect.addEventListener('change', () => { this.updateModeHint(); this.renderMatch(); });
    this.updateModeHint();

    // two ways to play: alone against bots, or in a room (friends, strangers, and bots for the empty places)
    this.playTabs = h('div', { class: 'tabs two', role: 'tablist', id: 'play-tabs' },
      ...[['solo', 'Solo vs bots'], ['room', 'Room']].map(([id, label]) => h('button', {
        type: 'button', class: 'tab', id: `tab-${id}`, role: 'tab', dataset: { play: id }, text: label,
        onclick: () => this.setPlay(id)
      })));

    this.soloPanel = h('div', { class: 'play-panel', id: 'solo-panel' },
      h('div', { class: 'hint', text: 'A private match for you alone. Bots fill your group and the enemy group, and they play like real soldiers.' }));

    this.roomInput = h('input', {
      id: 'room', type: 'text', value: this.prefs.room || 'public', maxlength: '24',
      autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', 'aria-label': 'Room code'
    });
    this.roomInput.addEventListener('input', () => this.onRoomInput());
    this.inviteBtn = h('button', { class: 'ghost small', type: 'button', id: 'btn-invite', text: 'Invite friends', onclick: () => this.shareInvite() });
    this.inviteNote = h('div', { class: 'hint', id: 'invite-note', role: 'status' });
    this.roomStatus = h('div', { class: 'hint room-status', id: 'room-status', role: 'status' });
    this.groupsBox = h('div', { class: 'groups hidden', id: 'groups' });
    this.roomPanel = h('div', { class: 'play-panel', id: 'room-panel' },
      h('label', { class: 'field' }, h('span', { text: 'Room' }), this.roomInput),
      h('div', { class: 'hint', text: 'Friends who type the same room code land in the same match.' }),
      h('div', { class: 'invite-row' }, this.inviteBtn),
      this.inviteNote,
      this.roomStatus,
      this.groupsBox);

    // which group to join (anybody may join either one)
    this.pickerSeg = h('div', { class: 'seg', id: 'team-picker', role: 'group', 'aria-label': 'Group' });
    this.pickerWrap = h('div', { class: 'field picker', id: 'picker-wrap' },
      h('span', { text: 'Your group' }), this.pickerSeg,
      h('div', { class: 'hint', id: 'picker-hint', text: 'Pick any group you like. Auto joins the smaller one.' }));

    // the room's rules, for whoever sets the room up
    this.sizeSeg = h('div', { class: 'seg', id: 'size-picker', role: 'group', 'aria-label': 'Group size' });
    this.sizeLabel = h('span', { text: 'Players per group' });
    this.botsInput = h('input', { id: 'bots-toggle', type: 'checkbox', 'aria-label': 'Fill empty places with bots' });
    this.botsInput.checked = this.bots;
    this.botsInput.addEventListener('change', () => { this.bots = this.botsInput.checked; this.renderMatch(); });
    this.botsRow = h('label', { class: 'row check', id: 'bots-row' }, h('span', { class: 'lbl', text: 'Fill empty places with bots' }), this.botsInput);
    this.diffSeg = h('div', { class: 'seg', id: 'difficulty-picker', role: 'group', 'aria-label': 'Bot skill' });
    this.diffField = h('div', { class: 'field', id: 'difficulty-field' }, h('span', { text: 'Bot skill' }), this.diffSeg);
    this.setupHint = h('div', { class: 'hint', id: 'setup-hint' });
    this.setupBox = h('div', { class: 'setup', id: 'setup' },
      h('h3', { text: 'Match setup' }),
      h('div', { class: 'field' }, this.sizeLabel, this.sizeSeg),
      this.botsRow,
      this.diffField,
      this.setupHint);

    const matchCard = h('section', { class: 'card', id: 'match-card' },
      h('h2', { text: 'Match' }),
      h('label', { class: 'field' }, h('span', { text: 'Mode' }), this.modeSelect),
      this.modeHint,
      this.playTabs,
      this.soloPanel,
      this.roomPanel,
      this.pickerWrap,
      this.setupBox);

    // --- border names card: any name for a group, one name per group
    this.nameInput = h('input', {
      id: 'team-name', type: 'text', maxlength: String(TEAM_NAME_MAX), value: this.prefs.myName || '',
      autocomplete: 'off', autocapitalize: 'words', spellcheck: 'false', placeholder: 'e.g. Siachen Wolves', 'aria-label': 'Your border name'
    });
    this.enemyInput = h('input', {
      id: 'enemy-name', type: 'text', maxlength: String(TEAM_NAME_MAX), value: this.prefs.enemyName || '',
      autocomplete: 'off', autocapitalize: 'words', spellcheck: 'false', placeholder: 'e.g. Thar Tigers', 'aria-label': 'Enemy border name'
    });
    for (const input of [this.nameInput, this.enemyInput]) input.addEventListener('input', () => this.setError(''));
    this.nameChips = h('div', { class: 'chips', id: 'name-chips' },
      ...NAME_SUGGESTIONS.map((text) => h('button', {
        type: 'button', class: 'chip-btn', text, onclick: () => { this.nameInput.value = text; this.setError(''); }
      })));
    this.nameHint = h('div', { class: 'hint', id: 'name-hint' });
    this.enemyHint = h('div', { class: 'hint', id: 'enemy-hint', text: 'You set this because you start the room. Leave it empty to keep the default.' });
    this.enemyField = h('div', { id: 'enemy-field' },
      h('label', { class: 'field' }, h('span', { text: 'Enemy border name (optional)' }), this.enemyInput),
      this.enemyHint);
    this.borderCard = h('section', { class: 'card', id: 'border-card' },
      h('h2', { text: 'Border' }),
      h('label', { class: 'field' }, h('span', { text: 'Your border name (optional)' }), this.nameInput),
      this.nameChips,
      this.nameHint,
      this.enemyField);
    this.renderMatch();

    // --- loadout card
    this.loadoutBody = h('div', { class: 'loadout-body' });
    this.weaponInfo = h('div', { class: 'weapon-info', id: 'weapon-info' });
    const loadoutCard = h('section', { class: 'card' }, h('h2', { text: 'Loadout' }), this.loadoutBody, this.weaponInfo);

    // --- deploy
    this.deployBtn = h('button', { class: 'deploy', id: 'deploy', type: 'button', text: 'DEPLOY', onclick: () => this.deploy() });
    this.deployRow = h('div', { class: 'deploy-row' }, this.deployBtn);

    // --- leaderboard
    this.boardBody = h('div', { class: 'board-body' });
    const boardCard = h('section', { class: 'card' },
      h('div', { class: 'card-head' },
        h('h2', { text: 'Leaderboard' }),
        h('button', { class: 'link', type: 'button', text: 'Refresh', onclick: () => this.loadLeaderboard() })),
      this.boardBody);

    // --- controls help
    const helpRows = this.isTouch
      ? [
        ['Left thumb', 'Move. Push the stick all the way out to sprint.'],
        ['Right thumb', 'Drag on the screen to look around.'],
        ['FIRE / AIM', 'Shoot, and zoom in on the sights.'],
        ['MORE', 'Missile strike, drones, healing items and camera view.']
      ]
      : [
        ['W A S D', 'Move · Shift sprint · Space jump · C crouch · Z prone · Q/E lean'],
        ['Mouse', 'Look · Left click fire · Right click aim · Wheel or 1-3 switch weapon'],
        ['R / G / T', 'Reload · Frag grenade · Smoke grenade'],
        ['4 / 5 / 6', 'Missile strike · FPV drone · Recon drone'],
        ['7 8 9 0', 'Bandage · First aid · Medkit · Energy drink'],
        ['F · V · Tab', 'Loot air-drop · Third-person view · Scoreboard']
      ];
    const help = h('details', { class: 'card help' },
      h('summary', { text: 'How to play' }),
      ...helpRows.map(([k, v]) => h('div', { class: 'help-row' }, h('b', { text: k }), h('span', { text: v }))));

    const tools = h('div', { class: 'lobby-tools' },
      h('button', { class: 'ghost', type: 'button', id: 'btn-settings', text: 'Settings', onclick: () => this.onOpenSettings() }),
      this.onFullscreen ? h('button', { class: 'ghost', type: 'button', id: 'btn-fullscreen', text: 'Full screen', onclick: () => this.onFullscreen() }) : null);

    this.root.replaceChildren(header, this.notice, this.error,
      h('div', { class: 'lobby-grid' },
        h('div', { class: 'col' }, accountCard, matchCard, this.borderCard, loadoutCard, this.deployRow),
        h('div', { class: 'col' }, boardCard, help, tools)),
      h('footer', { class: 'lobby-foot', text: 'Jai Hind. Play fair.' }));

    this.renderAccount();
    this.renderLoadout();
  }

  updateModeHint() {
    this.modeHint.textContent = MODES.find((m) => m.id === this.modeSelect.value)?.hint ?? '';
  }

  // ------------------------------------------------------------------ the match form
  setPlay(play) {
    this.play = play === 'solo' ? 'solo' : 'room';
    this.setError('');
    this.renderMatch();
    if (this.play === 'room') this.scheduleLookup(0);
    else this.stopLookup();
  }

  /** The room code in the box, or "public" when it is empty. */
  roomCode() {
    return this.roomInput.value.trim() || 'public';
  }

  /** What the game server said about the room in the box (null when it is a new room or nothing is known). */
  currentInfo() {
    if (this.play !== 'room') return null;
    const { status, info, roomId } = this.lookup;
    return status === 'found' && info && roomId === this.roomCode() ? info : null;
  }

  /** Puts a room code in the box (a friend's invite link) and looks at that room. */
  setRoom(code) {
    this.roomInput.value = code;
    this.play = 'room';
    this.onRoomInput();
  }

  onRoomInput() {
    this.setError('');
    this.lookupSeq++;
    this.lookupAbort?.abort();
    const code = this.roomCode();
    this.lookup = { status: ROOM_RE.test(code) ? 'checking' : 'idle', info: null, roomId: code };
    this.team = 'auto'; // the choice belonged to the room that was there before
    this.inviteNote.textContent = '';
    this.renderMatch();
    this.scheduleLookup(LOOKUP_DEBOUNCE_MS);
  }

  // ------------------------------------------------------------------ looking at the room
  /** Begin watching the room in the box. Called once the page is ready, and again whenever the lobby comes back. */
  start() {
    this.renderMatch();
    this.scheduleLookup(0);
  }

  stopLookup() {
    this.lookupSeq++;
    this.lookupAbort?.abort();
    this.lookupAbort = null;
    if (this.lookupTimer !== null) this.timers.clear(this.lookupTimer);
    this.lookupTimer = null;
  }

  scheduleLookup(delay) {
    if (this.lookupTimer !== null) this.timers.clear(this.lookupTimer);
    this.lookupTimer = null;
    if (this.play !== 'room' || !this.roomLookup) return;
    this.lookupTimer = this.timers.set(() => { this.lookupTimer = null; this.lookupNow(); }, delay);
  }

  async lookupNow() {
    const code = this.roomCode();
    if (this.play !== 'room' || !this.roomLookup || !ROOM_RE.test(code) || this.root.classList.contains('hidden')) return;
    this.lookupAbort?.abort();
    const seq = ++this.lookupSeq;
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    this.lookupAbort = controller;
    let result;
    try {
      result = await this.roomLookup(code, controller?.signal);
    } catch {
      result = { status: 'unavailable', info: null };
    }
    if (seq !== this.lookupSeq) return; // the player has typed something else since
    this.applyLookup(code, result ?? { status: 'unavailable', info: null });
    this.scheduleLookup(result?.status === 'busy' ? POLL_BUSY_MS : POLL_MS);
  }

  applyLookup(code, { status, info }) {
    const before = this.lookup;
    const sameRoom = before.roomId === code;
    // a hiccup while watching a room we already know changes nothing: keep what is on screen
    if ((status === 'unavailable' || status === 'busy') && sameRoom && before.status === 'found') return;
    this.lookup = { status, info: info ?? null, roomId: code };
    this.team = usableTeam(this.team, info);
    this.renderMatch();
  }

  // ------------------------------------------------------------------ inviting friends
  async shareInvite() {
    const code = this.roomCode();
    if (!ROOM_RE.test(code)) {
      this.setError(ROOM_ERROR);
      return;
    }
    this.setError('');
    const url = inviteLink(this.win?.location, code);
    const nav = this.win?.navigator;
    try {
      if (typeof nav?.share === 'function') {
        await nav.share({ title: 'Indian Border Ops 3D', text: `Join my match! Room code: ${code}`, url });
        return;
      }
    } catch (err) {
      if (err?.name === 'AbortError') return; // the player closed the share sheet
    }
    try {
      await nav.clipboard.writeText(url);
      this.inviteNote.textContent = 'Invite link copied. Send it to your friends.';
    } catch {
      this.inviteNote.textContent = `Send this link to your friends: ${url}`;
    }
  }

  // ------------------------------------------------------------------ drawing the match form
  /** Brings every part of the match form in line with what is chosen and what the server said. */
  renderMatch() {
    if (!this.roomStatus) return; // the form is not built yet
    const solo = this.play === 'solo';
    const { status } = this.lookup;
    const info = solo ? null : this.currentInfo();
    const mode = info?.mode ?? this.modeSelect.value;
    const teamMode = mode === 'TDM';
    if (status !== 'checking') this.creating = solo || status !== 'found';

    // tabs and panels
    for (const btn of this.playTabs.children) {
      const on = btn.dataset.play === this.play;
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-selected', on ? 'true' : 'false');
    }
    this.soloPanel.classList.toggle('hidden', !solo);
    this.roomPanel.classList.toggle('hidden', solo);

    // the room itself
    let statusText = solo ? '' : describeRoom(this.roomInfoStatus(), info);
    if (info && info.mode !== this.modeSelect.value) {
      statusText += ` (this room plays ${info.mode === 'FFA' ? 'Free For All' : 'Team Deathmatch'})`;
    }
    this.roomStatus.textContent = statusText;
    const showGroups = !solo && !!info && teamMode;
    this.groupsBox.classList.toggle('hidden', !showGroups);
    if (showGroups) this.renderGroups(info);

    // choosing a group
    this.team = usableTeam(this.team, info);
    this.pickerWrap.classList.toggle('hidden', !teamMode);
    if (teamMode) {
      const groups = groupChoices(info, this.size);
      renderSeg(this.doc, this.pickerSeg, [
        { value: 'auto', label: 'Auto' },
        ...groups.map((g) => ({ value: g.id, label: g.full ? `${g.name} (full)` : g.name, disabled: g.full }))
      ], this.team, (value) => { this.team = value; this.renderMatch(); });
    }

    // the room's rules: only for whoever sets the room up
    const showSetup = this.creating;
    this.setupBox.classList.toggle('hidden', !showSetup);
    if (showSetup) {
      this.sizeLabel.textContent = teamMode ? 'Players per group' : 'Players in the match';
      renderSeg(this.doc, this.sizeSeg,
        SIZE_CHOICES.map((n) => ({ value: n, label: String(teamMode ? n : n * 2) })),
        this.size, (value) => { this.size = value; this.renderMatch(); });
      this.botsRow.classList.toggle('hidden', solo);
      this.botsInput.checked = solo ? true : this.bots;
      const botsOn = solo || this.bots;
      this.diffField.classList.toggle('hidden', !botsOn);
      renderSeg(this.doc, this.diffSeg,
        DIFFICULTIES.map((d) => ({ value: d, label: DIFFICULTY_LABELS[d] })),
        this.difficulty, (value) => { this.difficulty = value; this.renderMatch(); });
      this.setupHint.textContent = botsOn
        ? (teamMode
          ? 'Bots fill every empty place and step aside when a real player joins. Matches with bots are practice and do not count on the leaderboard.'
          : 'Bots fill the empty places. Matches with bots are practice and do not count on the leaderboard.')
        : 'No bots: the match is played by real players only, and it counts on the leaderboard.';
    }

    this.renderBorder(info, mode);
  }

  /** The status word for the sentence under the room code. */
  roomInfoStatus() {
    if (!this.roomLookup) return 'idle';
    const { status, roomId } = this.lookup;
    if (roomId !== this.roomCode() && ROOM_RE.test(this.roomCode())) return 'checking';
    return status;
  }

  renderGroups(info) {
    const groups = groupChoices(info);
    const sig = JSON.stringify(groups.map((g) => [g.id, g.name, g.claimed, g.humans, g.bots, g.size, g.open]));
    if (this.groupsBox._sig === sig) return;
    this.groupsBox._sig = sig;
    this.groupsBox.replaceChildren(...groups.map((g) => el(this.doc, 'div', { class: `group${g.full ? ' full' : ''}`, dataset: { team: g.id } },
      el(this.doc, 'div', { class: `g-name team-${g.id}`, text: g.name }),
      el(this.doc, 'div', { class: 'g-count', text: `${g.humans}/${g.size} players` }),
      el(this.doc, 'div', {
        class: 'g-sub',
        text: [g.bots ? `${g.bots} bot${g.bots === 1 ? '' : 's'}` : '', g.full ? 'FULL' : `${g.open} open`].filter(Boolean).join(' · ')
      }))));
  }

  /** The border name boxes: which ones can be used, and why when one cannot. */
  renderBorder(info, mode) {
    const rules = nameRules({ mode, info, team: this.team });
    this.borderCard.classList.toggle('hidden', rules.mine === 'none');
    if (rules.mine === 'none') return;
    const locked = rules.mine === 'locked';
    this.nameInput.disabled = locked;
    this.nameInput.placeholder = locked
      ? (rules.lockedName ? `Locked: ${rules.lockedName}` : 'Both groups already have names')
      : 'e.g. Siachen Wolves';
    this.nameChips.classList.toggle('hidden', locked);
    // an idea that a group in this room already uses would be refused, so do not offer it
    const used = groupChoices(info).filter((g) => g.claimed).map((g) => g.name);
    for (const chip of this.nameChips.children) chip.classList.toggle('hidden', used.some((n) => sameTeamName(n, chip.textContent)));
    this.nameHint.textContent = locked
      ? (rules.lockedName ? `${rules.lockedName} already has its name in this room.` : 'Both groups in this room already have their names.')
      : (this.creating
        ? 'The name of your group. Any name works, in any language. Each group has one name.'
        : 'This group has no name yet. The first player to set one keeps it for everybody.');
    this.enemyField.classList.toggle('hidden', !(rules.enemy === 'free' && this.creating));
  }

  // ------------------------------------------------------------------ account card
  renderAccount() {
    const h = (tag, props, ...kids) => el(this.doc, tag, props, ...kids);
    if (this.session) {
      this.accountBody.replaceChildren(
        h('div', { class: 'who' },
          h('span', { class: 'who-name', id: 'who-name', text: this.session.callsign }),
          h('span', { class: `badge-chip ${this.session.guest ? 'guest' : 'acct'}`, text: this.session.guest ? 'GUEST' : 'ACCOUNT' })),
        h('div', { class: 'hint', text: this.session.guest ? 'Guests are not saved to the leaderboard.' : 'Your kills count toward the leaderboard.' }),
        h('button', { class: 'ghost', type: 'button', id: 'btn-signout', text: 'Switch soldier', onclick: () => this.clearSession() }));
      return;
    }

    const tabBtn = (id, label) => h('button', {
      type: 'button', class: `tab${this.tab === id ? ' on' : ''}`, dataset: { tab: id }, text: label,
      onclick: () => { this.tab = id; this.renderAccount(); }
    });
    this.callsignInput = h('input', {
      id: 'callsign', type: 'text', maxlength: '18', value: this.prefs.callsign || '',
      autocomplete: 'username', autocapitalize: 'off', spellcheck: 'false', placeholder: 'e.g. Rajput_07', 'aria-label': 'Callsign'
    });
    this.passwordInput = h('input', {
      id: 'password', type: 'password', maxlength: '128',
      autocomplete: this.tab === 'register' ? 'new-password' : 'current-password', 'aria-label': 'Password'
    });
    this.passwordInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') this.deploy(); });
    this.callsignInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') this.deploy(); });

    setChildren(this.accountBody,
      h('div', { class: 'tabs', role: 'tablist' }, tabBtn('guest', 'Guest'), tabBtn('login', 'Sign in'), tabBtn('register', 'Create account')),
      h('label', { class: 'field' }, h('span', { text: 'Callsign' }), this.callsignInput),
      this.tab === 'guest' ? null : h('label', { class: 'field' }, h('span', { text: 'Password' }), this.passwordInput),
      h('div', { class: 'hint', text: {
        guest: 'Jump straight in. Nothing is saved.',
        login: 'Sign in with your callsign and password.',
        register: '2-18 letters, numbers, dot, dash or underscore. Password: 6 or more characters.'
      }[this.tab] }));
  }

  // ------------------------------------------------------------------ loadout card
  setLoadout(loadout) {
    this.loadout = sanitizeLoadout(loadout);
    this.renderLoadout();
  }

  weaponsFor(slot) {
    const cats = this.slotRules[slot]?.categories ?? [];
    return Object.values(this.arsenal)
      .filter((w) => cats.includes(w.category) && !w.airdropOnly)
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  renderLoadout() {
    const h = (tag, props, ...kids) => el(this.doc, tag, props, ...kids);
    this.selects = {};
    const rows = LOADOUT_SLOTS.map((slot) => {
      const select = h('select', { id: `slot-${slot}`, 'aria-label': SLOT_LABELS[slot] },
        ...this.weaponsFor(slot).map((w) => h('option', { value: w.id, text: w.name })));
      select.value = this.loadout[slot];
      select.addEventListener('change', () => {
        if (isAllowedForSlot(slot, select.value)) this.loadout[slot] = select.value;
        this.focusSlot = slot;
        this.renderWeaponInfo();
      });
      select.addEventListener('focus', () => { this.focusSlot = slot; this.renderWeaponInfo(); });
      this.selects[slot] = select;
      return h('label', { class: 'field' }, h('span', { text: SLOT_LABELS[slot] }), select);
    });
    this.loadoutBody.replaceChildren(...rows);
    this.focusSlot = this.focusSlot ?? 'primary';
    this.renderWeaponInfo();
  }

  renderWeaponInfo() {
    const h = (tag, props, ...kids) => el(this.doc, tag, props, ...kids);
    const w = this.arsenal[this.loadout[this.focusSlot ?? 'primary']];
    if (!w) {
      this.weaponInfo.replaceChildren();
      return;
    }
    const stat = (label, value, max, text) => h('div', { class: 'stat' },
      h('span', { class: 'stat-label', text: label }),
      h('div', { class: 'stat-bar' }, h('i', { style: `width:${Math.max(4, Math.min(100, (value / max) * 100)).toFixed(0)}%` })),
      h('span', { class: 'stat-val', text }));
    this.weaponInfo.replaceChildren(
      h('div', { class: 'wi-head' }, h('b', { text: w.name }), h('span', { class: 'muted', text: ` ${w.caliber}` })),
      h('div', { class: 'wi-desc', text: w.description }),
      stat('Damage', w.damage, 130, String(w.damage)),
      stat('Fire rate', 1000 / w.fireRateMs, 14, `${(1000 / w.fireRateMs).toFixed(1)}/s`),
      stat('Range', w.range, 300, `${w.range} m`),
      stat('Magazine', w.magSize, 100, String(w.magSize)),
      stat('Mobility', (w.moveSpeedMult - 0.8) , 0.3, `${Math.round(w.moveSpeedMult * 100)}%`));
  }

  // ------------------------------------------------------------------ leaderboard card
  renderBoard(rows, matches) {
    const h = (tag, props, ...kids) => el(this.doc, tag, props, ...kids);
    if (!rows.length) {
      this.boardBody.replaceChildren(h('div', { class: 'muted', text: 'No ranked matches yet. Create an account and be the first.' }));
      return;
    }
    const table = h('div', { class: 'board' },
      h('div', { class: 'brow bhead' }, h('span', { text: '#' }), h('span', { class: 'bname', text: 'Callsign' }), h('span', { text: 'Score' }), h('span', { text: 'K/D' }), h('span', { text: 'Wins' })),
      ...rows.slice(0, 10).map((r) => h('div', { class: 'brow' },
        h('span', { text: r.rank }),
        h('span', { class: 'bname', text: r.callsign }),
        h('span', { text: r.stats.score }),
        h('span', { text: `${r.stats.kills}/${r.stats.deaths}` }),
        h('span', { text: r.stats.wins }))));
    const recent = matches.slice(0, 5).map((m) => {
      const result = m.draw ? 'Draw' : m.winnerTeam ? `${m.winnerTeam === 'bharat' ? 'Bharat' : 'OPFOR'} won` : m.winnerCallsign ? `${m.winnerCallsign} won` : 'Finished';
      const score = m.scores ? ` ${m.scores.bharat}-${m.scores.opfor}` : '';
      return h('div', { class: 'recent-row', text: `${m.mode} · ${result}${score}` });
    });
    setChildren(this.boardBody, table, recent.length ? h('div', { class: 'recent' }, h('h3', { text: 'Recent matches' }), ...recent) : null);
  }

  // ------------------------------------------------------------------ messages
  setNotice(text) {
    this.notice.textContent = text || '';
    this.notice.classList.toggle('hidden', !text);
  }

  setError(text) {
    this.error.textContent = text || '';
    this.error.classList.toggle('hidden', !text);
  }

  setBusy(on, label = 'DEPLOYING...') {
    this.busy = !!on;
    this.deployBtn.disabled = !!on;
    this.deployBtn.textContent = on ? label : 'DEPLOY';
  }

  show() {
    this.root.classList.remove('hidden');
    this.setBusy(false);
    this.team = 'auto';
    this.lookup = { status: 'idle', info: null, roomId: '' };
    this.renderMatch();
    this.scheduleLookup(0); // the room may have changed while the player was in a match
  }

  hide() {
    this.root.classList.add('hidden');
    this.stopLookup(); // no need to ask the server about rooms while a match is on
  }

  // ------------------------------------------------------------------ deploy
  /** Validates the form, signs in if needed, then hands over to the game. */
  async deploy() {
    if (this.busy) return;
    this.setError('');
    this.setNotice('');

    // check the room code and the border names before anything else, and pack the choices for the server
    const plan = planMatch({
      play: this.play, room: this.roomInput.value, mode: this.modeSelect.value, info: this.currentInfo(),
      team: this.team, myName: this.nameInput.value, enemyName: this.enemyInput.value,
      size: this.size, bots: this.bots, difficulty: this.difficulty
    });
    if (!plan.ok) {
      this.setError(plan.error);
      return;
    }
    const { roomId: room, mode, team, teamName, enemyName, settings } = plan.params;
    try {
      this.onGesture();
    } catch { /* sound or full screen refused: the game still starts */ }
    this.setBusy(true, this.session ? 'DEPLOYING...' : 'SIGNING IN...');
    let wakeTimer;

    try {
      let session = this.session;
      if (!session) {
        const callsign = this.callsignInput.value.trim();
        const password = this.passwordInput?.value ?? '';
        if (this.tab === 'guest') {
          if (callsign && !CALLSIGN_RE.test(callsign)) throw new Error('Callsign must be 2-18 characters: letters, numbers, dot, dash or underscore.');
        } else {
          if (!CALLSIGN_RE.test(callsign)) throw new Error('Callsign must be 2-18 characters: letters, numbers, dot, dash or underscore.');
          if (!password) throw new Error('Enter your password.');
          if (this.tab === 'register' && password.length < 6) throw new Error('Password must be at least 6 characters.');
        }
        const call = this.tab === 'guest' ? this.api.guest(callsign)
          : this.tab === 'login' ? this.api.login(callsign, password)
            : this.api.register(callsign, password);
        const { token, user } = await call;
        session = { token, callsign: user.callsign, guest: !!user.guest, id: user.id };
        this.prefs.callsign = this.tab === 'guest' && !callsign ? '' : user.callsign;
        this.saveSession(session);
        if (!user.guest && this.tab === 'login' && user.loadout) this.setLoadout(user.loadout);
      }

      this.prefs = {
        ...this.prefs,
        mode: this.modeSelect.value,
        room: this.play === 'room' ? this.roomCode() : this.prefs.room, // a solo match's private code is not worth remembering
        play: this.play,
        teamSize: this.size,
        bots: this.bots,
        difficulty: this.difficulty,
        myName: this.nameInput.value.trim(),
        enemyName: this.enemyInput.value.trim(),
        loadout: { ...this.loadout }
      };
      storage.set(PREFS_KEY, this.prefs);

      // registered players keep their weapons between visits (a failure here must not stop the game)
      if (!session.guest) this.api.saveLoadout(session.token, this.loadout).catch(() => {});

      this.setBusy(true, 'CONNECTING...');
      // a sleeping free server can take about a minute to wake: say so instead of looking frozen
      wakeTimer = setTimeout(() => this.setBusy(true, 'WAKING SERVER... UP TO 1 MIN'), 6000);
      await this.onDeploy({
        session, mode, roomId: room, loadout: { ...this.loadout }, team, teamName, enemyName, settings, play: this.play
      });
    } catch (err) {
      this.setError(err?.message || 'Something went wrong. Please try again.');
    } finally {
      clearTimeout(wakeTimer);
      this.setBusy(false);
    }
  }
}
