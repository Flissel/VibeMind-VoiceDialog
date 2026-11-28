const { createClient } = require('@supabase/supabase-js');
// Handprobe fuer Supabase Realtime. Adresse und Schluessel nur aus der Umgebung, nie im Code (oeffentliches Repo).
const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_ANON_KEY;
if (!url || !key) {
  console.error('SUPABASE_URL und SUPABASE_ANON_KEY setzen, dann: node test_rt.js');
  process.exit(2);
}
const supabase = createClient(url, key);
let n = 0;
const ch = supabase.channel('test');
ch.on('postgres_changes', { event: '*', schema: 'public', table: 'ideas' }, (p) => {
  n++;
  console.log(`[EVENT ${n}] ${p.eventType} - ${p.new?.title || p.old?.id || '?'}`);
});
ch.subscribe((status, err) => {
  console.log(`[STATUS] ${status}${err ? ' ERR: '+err.message : ''}`);
  if (status === 'SUBSCRIBED') {
    setTimeout(() => { console.log(`[DONE] ${n} events`); process.exit(0); }, 10000);
  } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
    process.exit(1);
  }
});
setTimeout(() => { console.log('[OVERALL TIMEOUT]'); process.exit(1); }, 15000);
