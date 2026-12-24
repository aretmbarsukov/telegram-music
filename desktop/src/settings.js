import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { DEFAULT_LANGUAGE } from '../ui/texts.js';

const DEFAULTS = { language: DEFAULT_LANGUAGE, mini: 'right', width: 1240, height: 800, trayHintShown: false, openHidden: false };

/** Small JSON settings file. `mini`: 'right' | 'left' | 'off'. */
export function createSettings(file) {
  let values = { ...DEFAULTS };
  try {
    values = { ...DEFAULTS, ...JSON.parse(readFileSync(file, 'utf8')) };
  } catch { /* First start. */ }
  return {
    get: name => values[name],
    set(changes) {
      Object.assign(values, changes);
      try {
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, JSON.stringify(values));
      } catch { /* Settings are a convenience. */ }
    },
  };
}
