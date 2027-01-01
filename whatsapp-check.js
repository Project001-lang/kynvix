// Checks the WhatsApp connection and links your WhatsApp account to your app. It never prints your keys.
require('dotenv').config();
const V = process.env.WHATSAPP_API_VERSION || 'v25.0';
const env = (n) => String(process.env[n] || '').trim();
const say = (ok, text) => console.log(`${ok ? 'OK     ' : 'PROBLEM'}  ${text}`);

async function graph(path, token, method = 'GET') {
  const r = await fetch(`https://graph.facebook.com/${V}/${path}`, { method, headers: { authorization: `Bearer ${token}` } });
  const data = await r.json();
  if (data.error) throw new Error(data.error.message);
  return data;
}

async function main() {
  const names = ['WHATSAPP_TOKEN', 'WHATSAPP_PHONE_ID', 'WHATSAPP_APP_SECRET', 'WHATSAPP_VERIFY_TOKEN'];
  const missing = names.filter((n) => !env(n));
  if (missing.length) return say(false, `Empty or missing in .env: ${missing.join(', ')}`);
  say(true, 'All four WHATSAPP lines are filled in.');
  const token = env('WHATSAPP_TOKEN');

  let info;
  try { info = (await graph(`debug_token?input_token=${encodeURIComponent(token)}`, token)).data; } catch (e) { return say(false, `Access token not accepted: ${e.message}`); }
  if (!info.is_valid) return say(false, 'Access token has expired. Generate a new one and put it in .env.');
  say(true, 'Access token works.');

  try {
    const phone = await graph(`${encodeURIComponent(env('WHATSAPP_PHONE_ID'))}?fields=display_phone_number`, token);
    if (!phone.display_phone_number) throw new Error('that ID is not a phone number');
    say(true, `Phone number ID belongs to ${phone.display_phone_number}`);
  } catch (e) { say(false, `WHATSAPP_PHONE_ID is wrong: ${e.message}`); }

  const ids = new Set(process.argv.slice(2));
  for (const s of info.granular_scopes || []) if (s.scope.startsWith('whatsapp_business')) for (const id of s.target_ids || []) ids.add(id);
  if (!ids.size) say(false, 'Could not find your WhatsApp Business Account ID. Run: node whatsapp-check.js YOUR_ACCOUNT_ID');
  for (const id of ids) {
    try {
      await graph(`${encodeURIComponent(id)}/subscribed_apps`, token, 'POST');
      say(true, `WhatsApp account ${id} is now linked to your app.`);
    } catch (e) { say(false, `Could not link WhatsApp account ${id}: ${e.message}`); }
  }

  try {
    const subs = (await graph(`${info.app_id}/subscriptions`, `${info.app_id}|${env('WHATSAPP_APP_SECRET')}`)).data || [];
    say(true, 'App secret matches your app.');
    const sub = subs.find((s) => s.object === 'whatsapp_business_account');
    if (!sub) return say(false, 'No webhook is saved in Meta. Click "Verify and save" again.');
    say(sub.active !== false, `Meta sends messages to: ${sub.callback_url}`);
    const fields = (sub.fields || []).map((f) => f.name || f);
    say(fields.includes('messages'), fields.includes('messages') ? '"messages" is subscribed.' : '"messages" is NOT subscribed.');
    try {
      const u = `${sub.callback_url}?hub.mode=subscribe&hub.verify_token=${encodeURIComponent(env('WHATSAPP_VERIFY_TOKEN'))}&hub.challenge=777`;
      const ok = (await (await fetch(u)).text()) === '777';
      say(ok, ok ? 'That address reaches Kynvix.' : 'That address does not reach Kynvix. Is the link old?');
    } catch { say(false, 'This PC could not open that address. Check the tunnel tab shows the same link.'); }
  } catch (e) { say(false, `App secret or webhook check failed: ${e.message}`); }
}
main().catch((e) => say(false, e.message));
