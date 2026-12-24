import { openedIn, translate } from './texts.js';

const { connect } = window;
const say = translate(openedIn());
const $ = id => document.getElementById(id);

function fail(message) {
  $('error').textContent = message;
  $('error').hidden = !message;
}

function explain() {
  $('steps').hidden = false;
  $('start').textContent = say('connectAgain');
}

async function start(viaChat) {
  fail('');
  try {
    await connect.start(viaChat);
    explain();
  } catch {
    fail(say('telegramFailed'));
  }
}

$('start').addEventListener('click', () => { void start(false); });
$('chat').addEventListener('click', () => { void start(true); });
// Telegram was opened before this window.
if (new URLSearchParams(location.search).has('waiting')) explain();

$('form').addEventListener('submit', async event => {
  event.preventDefault();
  const accepted = await connect.paste($('code').value);
  if (!accepted) fail(say('codeFailed'));
});
