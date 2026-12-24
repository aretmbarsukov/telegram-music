// What the browsers of older televisions lack: webOS 5 has Chromium 68, webOS 6
// has 79. The build rewrites the syntax (tv/build.mjs), these are the functions.

const add = (target, name, value) => {
  if (!(name in target)) Object.defineProperty(target, name, { value, configurable: true, writable: true });
};

add(Object, 'fromEntries', entries => {
  const result = {};
  for (const [key, value] of entries) result[key] = value;
  return result;
});
add(Object, 'hasOwn', (object, key) => Object.prototype.hasOwnProperty.call(object, key));
add(Array.prototype, 'flatMap', function flatMap(change) { return [].concat(...this.map(change)); });
add(Array.prototype, 'at', function at(index) { return this[index < 0 ? this.length + index : index]; });
add(String.prototype, 'replaceAll', function replaceAll(from, to) { return this.split(from).join(to); });

// Chromium 68 animates, but hides the class itself.
const animation = Object.getPrototypeOf(document.documentElement.animate([], 1));
if (!('finished' in animation)) {
  Object.defineProperty(animation, 'finished', {
    get() { return this.playState === 'finished' ? Promise.resolve(this) : new Promise(resolve => { this.onfinish = this.oncancel = () => resolve(this); }); },
  });
}
