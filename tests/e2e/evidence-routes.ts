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
];

const VALID_ROUTE_SLUGS = new Set(EVIDENCE_ROUTES.map((r) => r.slug));

export function validateEvidenceRouteSlugs(slugs: readonly string[]): void {
  const invalid = slugs.filter((slug) => !VALID_ROUTE_SLUGS.has(slug));
  if (invalid.length > 0) {
    throw new Error(`未知路由：${invalid.join(', ')}（可选：${EVIDENCE_ROUTES.map((r) => r.slug).join(', ')}）`);
  }
}
