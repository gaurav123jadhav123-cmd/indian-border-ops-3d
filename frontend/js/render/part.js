// Tiny helper shared by the world builders (terrain, sky, man-made things): it remembers what was
// added to the scene and what has to be disposed, so each builder can clean up after itself.
export function createPart(scene) {
  const disposables = [];
  const added = [];
  return {
    /** Remember something with a dispose() (geometry, material, texture). Returns it. */
    track(obj) {
      disposables.push(obj);
      return obj;
    },
    /** Add an object to the scene and remember it. Returns it. */
    add(obj) {
      scene.add(obj);
      added.push(obj);
      return obj;
    },
    dispose() {
      for (const obj of added) scene.remove(obj);
      for (const d of disposables) d.dispose?.();
      added.length = 0;
      disposables.length = 0;
    }
  };
}
