// Makes the APK for Android TV without Gradle:
//   node tv/android/build.mjs [luna-tv.apk]
// Needs a JDK and the Android tools: ANDROID_HOME, or the Debian packages
// aapt, apksigner, zipalign, dalvik-exchange and android-sdk-platform-23.
//   LUNA_ORIGIN    another server, for a test
//   LUNA_KEYSTORE  the key file and LUNA_KEYSTORE_PASSWORD its password.
//                  Without them the APK gets a throwaway key: Android installs
//                  an update only when it has the same key as the app before.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const VERSION = '1.0.0';
const VERSION_CODE = '1';
const MIN_SDK = '23';
const TARGET_SDK = '34';

const here = dirname(fileURLToPath(import.meta.url));
const output = resolve(process.argv[2] ?? 'luna-tv.apk');
const origin = process.env.LUNA_ORIGIN ?? 'https://app9110127305.tgcloud.ai';
if (!/^https?:\/\/[\w.:-]+$/.test(origin)) throw new Error('LUNA_ORIGIN must be like https://example.com');

const sdk = process.env.ANDROID_HOME ?? '/usr/lib/android-sdk';
const newest = folder => existsSync(folder)
  ? readdirSync(folder).filter(name => /\d/.test(name)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).at(-1) : null;
const tools = newest(join(sdk, 'build-tools'));
const tool = name => (tools && existsSync(join(sdk, 'build-tools', tools, name)) ? join(sdk, 'build-tools', tools, name) : name);
const platform = join(sdk, 'platforms', newest(join(sdk, 'platforms')) ?? '', 'android.jar');
if (!existsSync(platform)) throw new Error(`No android.jar in ${sdk}/platforms: set ANDROID_HOME`);
const run = (command, ...args) => execFileSync(command, args, { stdio: ['ignore', 'pipe', 'inherit'] }).toString();

mkdirSync(dirname(output), { recursive: true });
const work = mkdtempSync(join(tmpdir(), 'luna-tv-'));
try {
  const at = name => join(work, name);
  for (const name of ['gen', 'classes', 'stubs', 'dex', 'res/values']) mkdirSync(at(name), { recursive: true });
  writeFileSync(at('res/values/origin.xml'), `<?xml version="1.0" encoding="utf-8"?>\n<resources><string name="origin" translatable="false">${origin}</string><bool name="cleartext">${origin.startsWith('http:')}</bool></resources>\n`);
  run(tool('aapt'), 'package', '-f', '-m', '--auto-add-overlay', '-J', at('gen'), '-F', at('raw.apk'), '-M', join(here, 'AndroidManifest.xml'),
    '-S', join(here, 'res'), '-S', at('res'), '-I', platform, '--min-sdk-version', MIN_SDK, '--target-sdk-version', TARGET_SDK,
    '--version-code', VERSION_CODE, '--version-name', VERSION);
  const javac = (...args) => run('javac', '-nowarn', '-Xlint:-options', '--release', '8', '-encoding', 'UTF-8', ...args);
  javac('-d', at('stubs'), join(here, 'stubs/android/webkit/RenderProcessGoneDetail.java'));
  javac('-cp', [platform, at('stubs')].join(delimiter), '-d', at('classes'),
    join(here, 'src/MainActivity.java'), at('gen/ai/tgcloud/luna/tv/R.java'));
  if (tools && existsSync(join(sdk, 'build-tools', tools, 'd8'))) {
    const classes = readdirSync(at('classes'), { recursive: true }).filter(name => name.endsWith('.class')).map(name => join(at('classes'), name));
    run(tool('d8'), '--release', '--min-api', MIN_SDK, '--lib', platform, '--output', at('dex'), ...classes);
  } else run('dalvik-exchange', '--dex', `--min-sdk-version=${MIN_SDK}`, `--output=${at('dex/classes.dex')}`, at('classes'));
  execFileSync(tool('aapt'), ['add', at('raw.apk'), 'classes.dex'], { cwd: at('dex'), stdio: ['ignore', 'ignore', 'inherit'] });
  run(tool('zipalign'), '-f', '-p', '4', at('raw.apk'), at('aligned.apk'));

  let keystore = process.env.LUNA_KEYSTORE;
  let password = process.env.LUNA_KEYSTORE_PASSWORD;
  if (!keystore) {
    console.warn('No LUNA_KEYSTORE: signing with a throwaway key');
    keystore = at('key.p12');
    password = 'throwaway';
    run('keytool', '-genkeypair', '-keystore', keystore, '-storetype', 'PKCS12', '-storepass', password, '-alias', 'luna', '-keyalg', 'RSA',
      '-keysize', '2048', '-validity', '10000', '-dname', 'CN=Luna');
  }
  execFileSync(tool('apksigner'), ['sign', '--v4-signing-enabled', 'false', '--ks', keystore, '--ks-pass', 'env:LUNA_PASS', '--min-sdk-version', MIN_SDK, '--out', output, at('aligned.apk')],
    { stdio: ['ignore', 'inherit', 'inherit'], env: { ...process.env, LUNA_PASS: password } });
  console.log(`${output}: ${Math.round(readFileSync(output).length / 1024)} KB, ${VERSION}, ${origin}`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
