import { openDB } from 'idb';

/** Private device cache, partitioned by login. Never cache access tokens in the service worker. */
const storage = openDB('tillpoint-offline',1,{upgrade(db){db.createObjectStore('cache');db.createObjectStore('queue',{keyPath:'client_id'});}});
let session = JSON.parse(sessionStorage.getItem('tillpoint-session') || 'null');
export const currentSession = () => session;
export function setSession(value){session=value;value ? sessionStorage.setItem('tillpoint-session',JSON.stringify(value)) : sessionStorage.removeItem('tillpoint-session');}
export async function api(path,method='GET',body){
  const response=await fetch(`/api${path}`,{method,headers:{'content-type':'application/json',...(session ? {authorization:`Bearer ${session.token}`} : {})},body:body===undefined ? undefined : JSON.stringify(body)});
  const data=response.status===204 ? null : await response.json();
  if (!response.ok) throw new Error(data?.error || `Request failed (${response.status})`);
  return data;
}
/** Offline records are estimates, not receipts. Server acceptance is the only final sale. */
export async function cache(key,value){return (await storage).put('cache',value,`${session?.user.id}:${key}`);}
export async function cached(key){return (await storage).get('cache',`${session?.user.id}:${key}`);}
export async function queued(){return (await (await storage).getAll('queue')).filter(row=>row.owner===session?.user.id);}
export async function enqueue(body){return (await storage).put('queue',{...body,owner:session.user.id,queued_at:new Date().toISOString()});}
export async function removeQueued(id){return (await storage).delete('queue',id);}
export async function clearDevice(){const db=await storage;await db.clear('cache');await db.clear('queue');}
export function download(name,data,type='application/json'){
  const url=URL.createObjectURL(new Blob([typeof data==='string' ? data : JSON.stringify(data,null,2)],{type}));
  const anchor=document.createElement('a');anchor.href=url;anchor.download=name;anchor.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}

/**
 * Download a file the server generated (the Excel report exports) with the session token
 * attached, keeping the filename the server chose so the download matches its report.
 */
export async function apiDownload(path,fallbackName='tillpoint-export.xlsx'){
  const response=await fetch(`/api${path}`,{headers:session ? {authorization:`Bearer ${session.token}`} : {}});
  if (!response.ok){
    let message=`Download failed (${response.status})`;
    try{message=(await response.json()).error || message;}catch{}
    throw new Error(message);
  }
  const blob=await response.blob();
  const disposition=response.headers.get('content-disposition') || '';
  const match=disposition.match(/filename="?([^";]+)"?/);
  const url=URL.createObjectURL(blob);
  const anchor=document.createElement('a');
  anchor.href=url;anchor.download=match ? match[1] : fallbackName;anchor.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
