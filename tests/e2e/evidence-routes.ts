export const desktop = { width: 1280, height: 800 } as const;
export const wideDesktop = { width: 1920, height: 1080 } as const;
export const desktopViewports = [desktop, wideDesktop] as const;

export type PageEvidence = {
  route: string;
  label: string;
  viewport: '1920x1080' | '1280x800';
  overflowPx: number;
  seriousA11yViolations: number;
  screenshotRelPath: string;
  a11yViolationDetails?: string[];
};

export const EVIDENCE_ROUTES: ReadonlyArray<{ slug: string; label: string }> = [
  { slug: '01-login', label: '登录页' },
  { slug: '02-projects', label: '项目总览' },
  { slug: '03-project-table', label: '项目多维表格' },
  { slug: '03-project-table-bulk', label: '项目多维表格（批量选中态）' },
  { slug: '04-item-drawer', label: '工作项详情抽屉' },
  { slug: '05-project-board', label: '项目看板' },
  { slug: '06-project-stats', label: '项目成员统计' },
  { slug: '07-workload', label: '团队人力总览' },
  { slug: '08-my-tasks', label: '我的工作台' },
  { slug: '09-project-timeline', label: '项目时间线排期' },
  { slug: '10-changes', label: '变更记录' },
  { slug: '11-item', label: '工作项独立详情' },
  { slug: '12-settings', label: '项目设置' },
  { slug: '13-tokens', label: '只读令牌' },
  { slug: '14-admin', label: '工作区管理' },
  { slug: '15-create', label: '新建工作项' },
  { slug: '16-password', label: '首次更换密码' },
];

const VALID_ROUTE_SLUGS = new Set(EVIDENCE_ROUTES.map((r) => r.slug));

export function validateEvidenceRouteSlugs(slugs: readonly string[]): void {
  const invalid = slugs.filter((slug) => !VALID_ROUTE_SLUGS.has(slug));
  if (invalid.length > 0) {
    throw new Error(`未知路由：${invalid.join(', ')}（可选：${EVIDENCE_ROUTES.map((r) => r.slug).join(', ')}）`);
  }
}
