import { openedIn, translate } from './texts.js';

const { connect } = window;
const say = translate(openedIn());
const $ = id => document.getElementById(id);

function fail(message) {
  $('error').textContent = message;
  $('error').hidden = !message;
}

$('start').addEventListener('click', async () => {
  fail('');
  try {
    await connect.start();
    $('steps').hidden = false;
    $('start').textContent = say('connectAgain');
  } catch {
    fail(say('telegramFailed'));
  }
});

$('form').addEventListener('submit', async event => {
  event.preventDefault();
  const accepted = await connect.paste($('code').value);
  if (!accepted) fail(say('codeFailed'));
});
