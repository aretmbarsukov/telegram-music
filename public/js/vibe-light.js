// The living light behind "My Vibe": folds of silk in the three colours of the
// mood (--wave-a, -b, -c in app.css) that flow while music plays. Drawn with
// WebGL. Without it the blurred circles of the stylesheet stay.

/** The light is soft, so a small picture is enough: the browser scales it up. A graphics card that is too slow gets the next size. */
const MAX_PIXELS = [200_000, 110_000, 60_000];
/** At least this many ms between two pictures: all of them on a usual screen, every second one at 120 or 144 Hz. */
const FRAME_MS = 11.5;
/** How often the page is asked what it shows. Reading positions costs more than drawing. */
const LOOK_MS = 190;
/** The PC app keeps the page running while its window is hidden, so there the light is slowed down. */
const HIDDEN_FRAME_MS = 100;
/** Without a word from the app (up to 1.0.1) a window without focus counts as hidden after this time. */
const UNSEEN_MS = 5 * 60_000;

const VERTEX = 'attribute vec2 corner; void main() { gl_Position = vec4(corner, 0., 1.); }';
const FRAGMENT = `
precision highp float;
uniform vec2 middle;
uniform vec4 words;
uniform float unit, time, power;
uniform vec3 a, b, c;

// Simplex noise, shortened from github.com/stegu/webgl-noise: Copyright (C) 2011 Ashima Arts,
// (C) 2011-2016 Stefan Gustavson, distributed under the MIT License (see the LICENSE file there).
vec4 permute(vec4 x) { x = (x * 34. + 10.) * x; return x - floor(x / 289.) * 289.; }
float noise(vec3 v) {
  vec3 i = floor(v + dot(v, vec3(1. / 3.))), x0 = v - i + dot(i, vec3(1. / 6.));
  vec3 g = step(x0.yzx, x0.xyz), l = 1. - g, i1 = min(g, l.zxy), i2 = max(g, l.zxy);
  vec3 x1 = x0 - i1 + 1. / 6., x2 = x0 - i2 + 1. / 3., x3 = x0 - .5;
  i -= floor(i / 289.) * 289.;
  vec4 p = permute(permute(permute(i.z + vec4(0., i1.z, i2.z, 1.)) + i.y + vec4(0., i1.y, i2.y, 1.)) + i.x + vec4(0., i1.x, i2.x, 1.));
  vec4 j = p - 49. * floor(p / 49.), row = floor(j / 7.);
  vec4 x = (row * 2. + .5) / 7. - 1., y = (floor(j - 7. * row) * 2. + .5) / 7. - 1., h = 1. - abs(x) - abs(y);
  vec4 b0 = vec4(x.xy, y.xy), b1 = vec4(x.zw, y.zw), sh = -step(h, vec4(0.));
  vec4 a0 = b0.xzyw + (floor(b0) * 2. + 1.).xzyw * sh.xxyy, a1 = b1.xzyw + (floor(b1) * 2. + 1.).xzyw * sh.zzww;
  vec3 p0 = vec3(a0.xy, h.x), p1 = vec3(a0.zw, h.y), p2 = vec3(a1.xy, h.z), p3 = vec3(a1.zw, h.w);
  vec4 n = 1.79284291400159 - .85373472095314 * vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3));
  vec4 m = max(.6 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.);
  m *= m;
  return 42. * dot(m * m * n, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
}
float glow(vec2 p) { return exp(-1.8 * dot(p, p)); }

void main() {
  vec2 p = (gl_FragCoord.xy - middle) / unit;
  float t = time, far = length(p);
  // The plane is bent twice by slow noise, so the light flows like silk.
  vec2 q = p + .36 * vec2(noise(vec3(p * .8, t * .11)), noise(vec3(p * .8 + 7.3, t * .11)));
  vec2 r = q + .22 * vec2(noise(vec3(q * 1.5 + 3.1, t * .16)), noise(vec3(q * 1.5 - 5.2, t * .16)));
  // Three lights wander around each other. Where two meet the nearer one gives the colour: an even mix of far hues is grey.
  vec3 near = vec3(
    glow(r - vec2(-.44 + .18 * sin(t * .31), .22 - .20 * cos(t * .27))),
    glow(r - vec2(.46 + .16 * cos(t * .23), .14 - .24 * sin(t * .29))),
    glow(r - vec2(-.04 + .34 * sin(t * .19 + 2.), -.44 - .14 * cos(t * .33))) * 1.25);
  vec3 own = near * near * near;
  vec3 light = (a * own.x + b * own.y + c * own.z) * (near.x + near.y + near.z) / (own.x + own.y + own.z + 1e-9);
  float fold = noise(vec3(r * vec2(1.1, 1.9), t * .13));
  float fine = noise(vec3(r * vec2(2.4, 3.2) + fold, t * .10 + 9.));
  light *= .30 + 1.15 * pow(1. - abs(fold), 4.5) + .15 * pow(1. - abs(fine), 6.);
  // A ball with a soft edge that breathes; a faint halo stays around it.
  light *= mix(.05, 1., smoothstep(1.32, .15, length(mix(p, q, .8)) * (1. - .03 * sin(t * .8) * power)));
  vec3 colour = mix(vec3(.012, .008, .036), vec3(.004, .003, .012), smoothstep(.3, 2.2, far));
  colour += mix(a, b, smoothstep(-1.2, 1.2, q.x)) * .035 * exp(-1.1 * far * far);
  colour = 1.6 * (colour + light * (.62 + .42 * power));
  // The colours stay pure however strong the light is, and white is easy to read on it; dimmer behind the words.
  float bright = dot(colour, vec3(.2126, .7152, .0722));
  colour = max(mix(vec3(bright), colour, 1.08), 0.) / (1. + bright / .38);
  colour /= pow(1. + colour * colour * colour, vec3(1. / 3.));
  vec2 beside = (gl_FragCoord.xy - words.xy) / words.zw;
  colour *= 1. - .66 * exp(-pow(dot(beside, beside), 2.));
  float grain = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - .5;
  gl_FragColor = vec4(pow(colour, vec3(1. / 2.2)) + grain / 170., 1.);
}`;

function createProgram(gl) {
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.bindAttribLocation(program, 0, 'corner');
  gl.linkProgram(program);
  return gl.getProgramParameter(program, gl.LINK_STATUS) ? program : null;
}

let shown = true;
globalThis.lunaDesktop?.onShown?.(value => { shown = value; });

/** "#8b7bff" as linear light, so that colours mix like light does. */
const toLight = hex => [1, 3, 5].map(at => (Number.parseInt(hex.slice(at, at + 2), 16) / 255) ** 2.2);

/** The track box is keyed "<id>:<liked>:…". */
const trackOf = box => box.dataset.key?.split(':')[0];

/**
 * Draws behind `wave` until it leaves the page. Reads what to show from the
 * element: the class is-playing, the colours, the track and where the play
 * button is. Returns false when WebGL is missing or only slow software.
 */
export function lightUp(wave) {
  const [art, button, box, tools] = ['.wave-art', '#wave-play', '#wave-track', '.wave-tools'].map(selector => wave.querySelector(selector));
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false, failIfMajorPerformanceCaveat: true, powerPreference: 'low-power' });
  const program = gl && createProgram(gl);
  if (!program) return false;
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const uniforms = Object.fromEntries(['middle', 'words', 'unit', 'time', 'power', 'a', 'b', 'c'].map(name => [name, gl.getUniformLocation(program, name)]));
  art.append(canvas);
  art.classList.add('is-live');
  canvas.addEventListener('webglcontextlost', () => { canvas.remove(); art.classList.remove('is-live'); }, { once: true });

  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let called = 0, calls = 0, waited = 0, last = 0, seen = 0, looked = -LOOK_MS, step = 0;
  let time = 4, power = 0, swell = 0, playing = 0, track = trackOf(box), clothes, wanted, colours, goal, places, density, size, drawn;

  const look = () => {
    playing = Number(wave.classList.contains('is-playing'));
    // The colours change with the chosen mood and with every track.
    if (clothes !== wave.dataset.mood + wave.style.cssText) {
      clothes = wave.dataset.mood + wave.style.cssText;
      const style = window.getComputedStyle(wave);
      wanted = ['--wave-a', '--wave-b', '--wave-c'].flatMap(name => toLight(style.getPropertyValue(name).trim()));
      wanted.push(Number(style.getPropertyValue('--wave-pace')) || 1);
    }
    // Every new track lets the light swell for a moment.
    if (trackOf(box) !== track) {
      track = trackOf(box);
      swell = still ? 0 : 1;
    }
    // The light sits behind the play button and glides after it when the page changes.
    const [{ width, height, left, top }, play, title, below] = [canvas, button, box, tools].map(element => element.getBoundingClientRect());
    goal = [
      play.left + play.width / 2 - left, play.top + play.height / 2 - top,
      (title.top + below.bottom) / 2 - top, Math.max(title.width, below.width) / 2 + 100, (below.bottom - title.top) / 2 + 55,
      Math.min(400, Math.max(190, width * .4)),
    ];
    density = Math.min(1, Math.sqrt(MAX_PIXELS[step] / (width * height)));
    size = [width, height].map(value => Math.max(1, Math.round(value * density)));
    if (canvas.width !== size[0] || canvas.height !== size[1]) {
      [canvas.width, canvas.height] = size;
      gl.viewport(0, 0, ...size);
    }
  };

  const frame = now => {
    if (!canvas.isConnected) return gl.getExtension('WEBGL_lose_context')?.loseContext();
    window.requestAnimationFrame(frame);
    if (now - called < 200) {
      calls++;
      waited += now - called;
    }
    called = now;
    if (calls === 60) {
      if (!still && waited / calls > 22 && step < MAX_PIXELS.length - 1) step++;
      calls = waited = 0;
    }
    if (!globalThis.lunaDesktop || document.hasFocus()) seen = now;
    if (now - last < (shown && now - seen < UNSEEN_MS ? FRAME_MS : HIDDEN_FRAME_MS)) return;
    // After a stall it goes on where it was instead of jumping.
    const seconds = Math.min(now - last, 50) / 1000;
    last = now;
    if (now - looked >= LOOK_MS) {
      looked = now;
      look();
    }
    const share = still ? 1 : 1 - Math.exp(-seconds / .7);
    const ease = (from, to) => from?.map((value, at) => value + (to[at] - value) * share) ?? to;
    colours = ease(colours, wanted);
    places = ease(places, goal);
    power += (playing - power) * share;
    swell -= swell * share;
    if (still) {
      const next = JSON.stringify([power, colours, places, size]);
      if (next === drawn) return;
      drawn = next;
    } else time += seconds * (.45 + .75 * power + 1.6 * swell) * colours[9];

    const [x, y, wordsY, wordsWidth, wordsHeight, unit] = places.map(value => value * density);
    gl.uniform2f(uniforms.middle, x, size[1] - y);
    gl.uniform4f(uniforms.words, x, size[1] - wordsY, wordsWidth, wordsHeight);
    gl.uniform1f(uniforms.unit, unit);
    gl.uniform1f(uniforms.time, time);
    gl.uniform1f(uniforms.power, power + .5 * swell);
    ['a', 'b', 'c'].forEach((name, at) => gl.uniform3fv(uniforms[name], colours.slice(at * 3, at * 3 + 3)));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  window.requestAnimationFrame(frame);
  return true;
}
