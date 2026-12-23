const { connect } = window;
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
    $('start').textContent = 'Відкрити Telegram ще раз';
  } catch {
    fail('Не вдалося відкрити Telegram.');
  }
});

$('form').addEventListener('submit', async event => {
  event.preventDefault();
  const accepted = await connect.paste($('code').value);
  if (!accepted) fail('Код не підходить. Натисни «Відкрити Telegram ще раз» і скопіюй новий.');
});
