/** Positive forum/session evidence is required; error/challenge/redirect pages never prove a login. */
export function detectLogin(html:string,url:string,hasSession:boolean):boolean {
 let parsed:URL;try{parsed=new URL(url)}catch{return false}
 if(parsed.protocol!=='https:'||!['www.unknowncheats.me','unknowncheats.me'].includes(parsed.hostname)||!parsed.pathname.startsWith('/forum/'))return false;
 if(!hasSession||/cf-chl-|challenge-platform|just a moment|checking your browser/i.test(html))return false;
 if(/name\s*=\s*["']vb_login_username["']/i.test(html))return false;
 return /(?:href\s*=\s*["'][^"']*usercp\.php|login\.php\?[^"']*do=logout)/i.test(html);
}
