'use client';

import { useActionState,useState } from 'react';
import { issueProjectToken,revokeProjectToken } from './actions';

export function IssueToken({projectId}:{projectId:string}) {
  const [state,action,pending]=useActionState(issueProjectToken.bind(null,projectId),{});
  const [hidden,setHidden]=useState<string>();
  return <form action={action}>
    <label>令牌名称 <input name="name" maxLength={120} required/></label>{' '}
    <label>到期时间（含时区） <input name="expiresAt" placeholder="2027-01-01T00:00:00+08:00" maxLength={40} required/></label>{' '}
    <button disabled={pending}>签发只读令牌</button>
    {state.error&&<p role="alert">{state.error}</p>}
    {state.secret&&state.secret!==hidden&&<p role="status">请立即保存，仅在本次签发后展示：<code>{state.secret}</code>{' '}
      <button type="button" onClick={()=>setHidden(state.secret)}>隐藏</button></p>}
  </form>;
}
export function RevokeToken({projectId,tokenId}:{projectId:string;tokenId:string}) {
  const [state,action,pending]=useActionState(revokeProjectToken.bind(null,projectId,tokenId),{});
  return <form action={action}><button disabled={pending||state.revoked}>撤销令牌</button>{state.error&&<span role="alert">{state.error}</span>}</form>;
}
