import { expect,test } from '@playwright/test';
import { startTestWeb } from '../support/fixtures';
import { withTestDatabase } from '../support/setup-db';
import { bootstrapAdmin } from '../../src/server/accounts/admin';
import { login,SESSION_COOKIE } from '../../src/server/accounts/auth';
import { createProject } from '../../src/server/projects/access';
import { createItem } from '../../src/server/work-items/commands';
import { listStatuses,saveIteration } from '../../src/server/work-items/settings';

test('member count drills into the same items; backlog has changes but no member report',async({page,context})=>{
  const clean=await withTestDatabase();
  let web:Awaited<ReturnType<typeof startTestWeb>>|undefined;
  try {
    const password='Reporting browser password 2026!';
    const actor={kind:'user' as const,...await bootstrapAdmin({login:'root',displayName:'统计负责人',password})};
    const p=await createProject(actor,{code:'REPORT',name:'项目报表',adminUserId:actor.userId});
    const i=await saveIteration(actor,p.id,{name:'报表迭代',startsOn:'2026-10-01',endsOn:'2026-10-10'});
    const scope={kind:'iteration' as const,iterationId:i.id};
    const done=(await listStatuses(actor,p.id))[2];
    await createItem(actor,p.id,{title:'成员已完成任务',scope,assigneeId:actor.userId,statusId:done.id});
    await createItem(actor,p.id,{title:'成员未完成任务',scope,assigneeId:actor.userId});
    await createItem(actor,p.id,{title:'待办池新建',scope:{kind:'backlog'}});
    web=await startTestWeb();
    await context.addCookies([{name:SESSION_COOKIE,value:(await login('root',password)).secret,url:web.url}]);
    await page.goto(`${web.url}/projects/${p.id}?scope=${i.id}`);
    await expect(page.getByRole('link',{name:'成员统计'})).toBeVisible();
    await page.getByRole('link',{name:'成员统计'}).click();
    const row=page.getByRole('row').filter({has:page.getByRole('rowheader',{name:'统计负责人',exact:true})});
    await expect(row).toContainText('50%');
    await row.getByRole('link',{name:'1',exact:true}).click();
    await expect(page.getByRole('link',{name:/成员已完成任务/})).toBeVisible();
    await expect(page.getByRole('link',{name:/成员未完成任务/})).toHaveCount(0);
    await page.goto(`${web.url}/projects/${p.id}?scope=backlog`);
    await expect(page.getByRole('link',{name:'成员统计'})).toHaveCount(0);
    await page.getByRole('link',{name:'变更记录'}).click();
    await expect(page.getByRole('link',{name:/待办池新建/})).toBeVisible();
  } finally {try{await web?.close();}finally{await clean();}}
});
