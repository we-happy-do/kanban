import { expect,test } from '@playwright/test';
import { startTestWeb } from '../support/fixtures';
import { withTestDatabase } from '../support/setup-db';
import { bootstrapAdmin,createAccount,setProjectMembership } from '../../src/server/accounts/admin';
import { changePassword,login,SESSION_COOKIE } from '../../src/server/accounts/auth';
import { createProject } from '../../src/server/projects/access';
import { createItem } from '../../src/server/work-items/commands';
import { db } from '../../src/server/db';

test('isolates personal views, restricts team edits, falls back after deletion, and exports matching pages only',async({page,context,browser})=>{
  const clean=await withTestDatabase();
  let web:Awaited<ReturnType<typeof startTestWeb>>|undefined;
  try {
    const password='View browser password 2026!';
    const root={kind:'user' as const,...await bootstrapAdmin({login:'root',displayName:'管理员',password})};
    const member=await createAccount(root,{login:'member',displayName:'成员'});
    const p=await createProject(root,{code:'VIEWS',name:'视图管理',adminUserId:root.userId});
    const foreign=await createProject(root,{code:'OTHER',name:'另一项目',adminUserId:root.userId});
    await setProjectMembership(root,p.id,member.userId,'member');
    await createItem(root,foreign.id,{title:'目标 其他项目',scope:{kind:'backlog'}});
    const first=await createItem(root,p.id,{title:'目标 1',scope:{kind:'backlog'}});
    await db.query(`insert into work_items(id,project_id,number,title,type,status_id,priority)
      select gen_random_uuid(),$1,n,'目标 '||n,'task',$2,'normal' from generate_series(2,51) n`,[p.id,first.statusId]);
    await db.query(`insert into work_items(id,project_id,number,title,type,status_id,priority)
      values(gen_random_uuid(),$1,52,'其他标题','task',$2,'normal')`,[p.id,first.statusId]);
    web=await startTestWeb();
    const url=`${web.url}/projects/${p.id}`;
    await context.addCookies([{name:SESSION_COOKIE,value:(await login('root',password)).secret,url:web.url}]);
    await page.goto(url);
    await expect(page.getByLabel('视图名称')).toBeVisible();
    await page.getByLabel('视图名称').fill('管理员个人');
    await page.getByRole('button',{name:'保存新视图'}).click();
    await expect(page).toHaveURL(/view=/);
    const privateUrl=page.url();
    const privateExportHref=(await page.getByRole('link',{name:'导出 CSV'}).getAttribute('href'))!;
    await page.getByLabel('视图名称',{exact:true}).fill('全组例会');
    await page.getByLabel('视图可见性').selectOption('team');
    await page.getByRole('button',{name:'保存新视图'}).click();
    await expect(page.getByLabel('已保存视图').locator('option:checked')).toHaveText('团队 · 全组例会');
    const teamUrl=page.url();
    const other=await browser.newContext();
    try {
      const temporary=await login('member',member.credential);
      await other.addCookies([{name:SESSION_COOKIE,value:temporary.secret,url:web.url}]);
      expect((await other.request.get(`${url}/export`)).status()).toBe(403);
      const session=await changePassword(temporary.secret,password);
      await other.addCookies([{name:SESSION_COOKIE,value:session.secret,url:web.url}]);
      const memberPage=await other.newPage();
      await memberPage.goto(privateUrl);
      await expect(memberPage.getByRole('alert').filter({hasText:'已删除或不可见'})).toBeVisible();
      await expect(memberPage.getByRole('option',{name:'个人 · 管理员个人'})).toHaveCount(0);
      const privateExport=await other.request.get(new URL(privateExportHref,web.url).href);
      expect(privateExport.status()).toBe(404);
      expect(await privateExport.json()).toEqual({error:'not_found'});
      await memberPage.goto(teamUrl);
      await expect(memberPage.getByLabel('已保存视图').locator('option:checked')).toHaveText('团队 · 全组例会');
      await expect(memberPage.getByRole('button',{name:'更新当前视图'})).toHaveCount(0);
      await expect(memberPage.getByRole('button',{name:'删除当前视图'})).toHaveCount(0);
      const staleHref=(await memberPage.getByRole('link',{name:'导出 CSV'}).getAttribute('href'))!;
      const staleUrl=new URL(staleHref,web.url).href;
      expect((await other.request.get(staleUrl)).status()).toBe(200);
      await page.getByRole('button',{name:'删除当前视图'}).click();
      await expect(page.getByRole('alert').filter({hasText:'已删除或不可见'})).toBeVisible();
      const deletedExport=await other.request.get(staleUrl);
      expect(deletedExport.status()).toBe(404);
      expect(await deletedExport.json()).toEqual({error:'not_found'});
      await memberPage.goto(url);
      await memberPage.getByLabel('搜索标题或编号').fill('目标');
      await memberPage.getByRole('button',{name:'应用表格配置'}).click();
      await expect(memberPage).toHaveURL(/&q=/);
      await expect(memberPage.getByRole('link',{name:'下一页'})).toBeVisible();
      await expect(memberPage.getByRole('link',{name:'目标 51',exact:true})).toHaveCount(0);
      const href=await memberPage.getByRole('link',{name:'导出 CSV'}).getAttribute('href');
      const response=await other.request.get(new URL(href!,web.url).href);
      expect(response.ok()).toBe(true);
      const csv=await response.text();
      expect(csv).toContain('目标 51');
      expect(csv).not.toMatch(/其他项目|其他标题/);
    } finally { await other.close(); }
  } finally {try{await web?.close();}finally{await clean();}}
});
