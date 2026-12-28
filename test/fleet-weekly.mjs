process.env.FLEET_WEEKLY_NO_MAIN='1';
const { channel } = await import(new URL("../bin/fleet-weekly", import.meta.url).pathname);
const ours = new Set(['ugig.net','rssamp.com']);
const cases = [['', 'ugig.net','direct'],['google.com','ugig.net','search'],['www.google.co.uk','x.com','search'],['mail.google.com','ugig.net','referral'],['chatgpt.com','ugig.net','ai'],['com.reddit.frontpage','ugig.net','social'],['rssamp.com','ugig.net','internal'],['ugig.net','ugig.net','internal'],['tavi.pit.world','ugig.net','internal'],['jubt5.one','ugig.net','referral'],['com.google.android.googlequicksearchbox','ugig.net','search'],['bsky.app','ugig.net','social']];
let bad=0; for (const [r,s,w] of cases){const g=channel(r,s,ours); if(g!==w){bad++;console.log('FAIL',r,s,g,w);}}
console.log(bad?`${bad} failed`:`all ${cases.length} ok`); process.exit(bad?1:0);
