import {createHash,createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
export const EXTENSION_ORIGIN='chrome-extension://idmhanbmflcepmihpaclmdiaekddehhm';
const UUID='[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
const PROFILE_TOKEN=new RegExp('^tp_('+UUID+')\\.([A-Za-z0-9_-]{43})$','i');
export const hashToken=token=>createHash('sha256').update(token).digest('hex');
export const newControllerToken=()=> 'tc_'+randomBytes(32).toString('base64url');
export const newProfileToken=id=> 'tp_'+id+'.'+randomBytes(32).toString('base64url');
export const SESSION_LABEL='taboom-session-v1';
/** A short-lived server challenge that a real TabOOM instance can prove knowledge of. */
export const newNonce=()=>randomBytes(24).toString('base64url');
/**
 * Proof that this process knows the controller token, keyed by a challenge the
 * caller chose. The secret itself never travels, and a proof for one challenge
 * is worthless for any other challenge, so a local impostor cannot replay it.
 */
export const sessionProof=(token,challenge)=>createHmac('sha256',token).update(SESSION_LABEL+':'+challenge).digest('base64url');
export function verifySessionProof(token,challenge,proof){
  if(typeof challenge!=='string'||typeof proof!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(proof))return false;
  if(typeof token!=='string'||!token)return false;
  return timingSafeEqual(Buffer.from(sessionProof(token,challenge)),Buffer.from(proof));
}
export function verifyToken(token,expectedHash) {
  if(typeof token!=='string'||token.length>256||typeof expectedHash!=='string'||!/^[0-9a-f]{64}$/.test(expectedHash))return false;
  return timingSafeEqual(Buffer.from(hashToken(token),'hex'),Buffer.from(expectedHash,'hex'));
}
export function authenticate(header,controllerHash,repository) {
  if(typeof header!=='string'||!/^Bearer [^\s]+$/.test(header))return null;
  const token=header.slice(7);
  if(verifyToken(token,controllerHash))return {role:'controller'};
  const match=PROFILE_TOKEN.exec(token);
  if(!match)return null;
  const profileId=match[1].toLowerCase();
  return verifyToken(token,repository.getAuthHash(profileId))?{role:'profile',profileId}:null;
}
export function allowedOrigins(values=[]) {
  const result=new Set([EXTENSION_ORIGIN]);
  for(const value of values) {
    const url=new URL(value);
    if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.origin!==value)throw new Error('UI origins must be complete origins without paths');
    result.add(value);
  }
  return result;
}
