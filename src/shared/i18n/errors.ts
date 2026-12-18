import { domainLabel } from './domain';
const errors: Record<string, string> = {
  不支持的附件文件类型: 'Unsupported attachment type.',
  内置流程模板不可修改: 'Built-in workflows cannot be edited.',
  '子任务标题不能为空。': 'Enter a subtask title.',
  字段类型创建后不可修改: 'Field types cannot be changed after creation.',
  工作项不能关联自身: 'An item cannot link to itself.',
  已存在相同关联: 'This link already exists.',
  无效的日历日期: 'Invalid calendar date.',
  无效的日期格式: 'Invalid date format.',
  无效的时区参数: 'Invalid time zone.',
  无效的时间对象: 'Invalid date and time.',
  无效的时间戳: 'Invalid timestamp.',
  无效的月份数值: 'Invalid month.',
  '无权修改所选容量配置。': 'You cannot edit these capacity settings.',
  '无权修改此工作项状态。': 'You cannot change this status.',
  '无权删除此附件。': 'You cannot delete this attachment.',
  '无权执行此操作。': 'Permission denied.',
  '无权操作。': 'Permission denied.',
  '无权操作工作项关联。': 'You cannot manage item links.',
  '无权操作此工作项。': 'You cannot modify this item.',
  '无权管理此流程配置。': 'You cannot manage this workflow.',
  '无权编辑此工作项。': 'You cannot edit this item.',
  '无权编辑此工作项排期。': 'You cannot edit this schedule.',
  '无权进行此操作。': 'Permission denied.',
  '无法修改状态。': 'Could not update status.',
  '无法停用。': 'Could not disable status.',
  无法解析时区日期: 'Could not resolve the date in this time zone.',
  '标题不能为空。': 'Enter a title.',
  '状态名称不能为空。': 'Enter a status name.',
  请先更换默认状态: 'Choose another default status first.',
  '请先登录。': 'Sign in first.',
  '请检查流程配置。': 'Check the workflow settings.',
  '请检查输入。': 'Check your input.',
  请选择字段类型: 'Select a field type.',
  '选项 ID 不能重复': 'Option IDs must be unique.',
  附件内容不能为空: 'Attachments cannot be empty.',
  '项目不可见。': 'Project unavailable.',
  '项目或工作项不可见。': 'Project or item unavailable.',
  '项目或迭代不可见。': 'Project or sprint unavailable.',
  预估人天请输入有效数字: 'Enter a valid estimate.',
  不能关联已归档的父工作项: 'An archived item cannot be a parent.',
  不能将工作项迁移到自身名下: 'An item cannot be moved under itself.',
  '两项之间已存在反向前置依赖，不能形成循环': 'The reverse dependency already exists.',
  '仅已启用的“未开始”状态可设为默认状态。': 'Only an enabled To Do status can be the default.',
  '仅支持两层层级，不能将子工作项设为父工作项': 'Subtasks cannot have children.',
  '仅项目管理员可执行迭代结转。': 'Only project admins can roll over a sprint.',
  '创建该前置依赖会形成循环依赖，请检查链路': 'This dependency would create a cycle.',
  同一范围内已存在同名模板: 'A template with this name already exists in this scope.',
  '启用的状态存在重名，请先改名再保存模板': 'Rename duplicate active statuses before saving.',
  '容量数值不合法：月标准须为 0–31、周标准须为 0–7、个人上限须为 0–31（最多两位小数），备注不超过 120 字。':
    'Enter 0–31 days per month, 0–7 per week and 0–31 per person, with up to two decimal places. Notes must be 120 characters or fewer.',
  '容量配置发生冲突，请刷新后重试。': 'Capacity settings changed. Refresh and try again.',
  '工作项不存在或已无权查看。': 'Item unavailable or access denied.',
  工作项不能将自身设为父工作项: 'An item cannot be its own parent.',
  '工作项已变化，未修改状态。请刷新后再试。': 'Status unchanged because the item changed. Refresh and try again.',
  '工作项已变更、被转派或所在迭代已归档，请刷新后重试。':
    'The item changed, was reassigned or belongs to an archived sprint. Refresh and try again.',
  '工作项已归档，当前为只读状态': 'Archived items are read-only.',
  '工作项已归档，无法修改评论或验收清单。': 'Comments and checklists on archived items are read-only.',
  '工作项已更改，请刷新后重试。': 'The item changed. Refresh and try again.',
  '工作项已更改，请检查当前版本后重试。': 'Review the latest version of this item and try again.',
  '工作项或关联记录不存在或不可见。': 'Item or link unavailable.',
  '工作项或协作记录不存在或不可见。': 'Item or collaboration record unavailable.',
  '工作项或迭代已变化，请刷新后重试。': 'The item or sprint changed. Refresh and try again.',
  '工作项或项目已归档，无法删除附件。': 'Attachments on archived items or projects cannot be deleted.',
  '工作项或项目状态已变更，请刷新后重试。': 'The item or project changed. Refresh and try again.',
  已归档工作项不能新增关联: 'Archived items cannot be linked.',
  已归档工作项不能移除关联: 'Links on archived items cannot be removed.',
  '已有子工作项（含已归档）的工作项不能再关联父工作项':
    'Items with children, including archived children, cannot have a parent.',
  开始日期不能晚于结束日期: 'Start date must be on or before the end date.',
  '当前流转规则不允许流转至此状态，允许的目标状态：': 'Allowed transitions: ',
  '当前迭代已归档，无法执行结转': 'This sprint is archived and cannot be rolled over.',
  '当前迭代已归档，无法新建工作项。': 'You cannot create items in an archived sprint.',
  '所选包含存在未归档子任务的父工作项，其预估人天由子任务自动汇总，不可直接修改':
    'Estimates for parents with active children are calculated automatically.',
  '所选包含已有子工作项（含已归档）的父工作项，无法迁移为子任务':
    'Parents with children, including archived children, cannot become subtasks.',
  '所选工作项已被其他人修改，请刷新后重试': 'Selected items changed. Refresh and try again.',
  '排期日期无效，请检查后重试。': 'Check the schedule dates and try again.',
  '操作冲突，请刷新后重试。': 'Conflicting changes. Refresh and try again.',
  文本附件不允许包含空字节: 'Text files cannot contain null bytes.',
  '文本附件必须是有效的 UTF-8 编码': 'Text files must use valid UTF-8 encoding.',
  '无效的日期格式，应为 YYYY-MM-DD': 'Use YYYY-MM-DD.',
  '无效的月份格式，应为 YYYY-MM': 'Use YYYY-MM.',
  '无权在此项目中新建工作项。': 'You cannot create items in this project.',
  '无法保存，请检查字段或选择有效状态与负责人。': 'Check the fields, status and assignee before saving.',
  '无法修改状态。请检查状态和项目权限。': 'Check the status and project permissions.',
  '无法修改状态，请检查目标状态。': 'Check the target status.',
  '无法加载父工作项候选列表。': 'Could not load parent items.',
  '无法找到可用的账户或项目。': 'Account or project unavailable.',
  '无法找到可用的账户、项目或令牌。': 'Account, project, or token unavailable.',
  '无法撤销，请检查权限或刷新页面。': 'Could not revoke the token. Check permissions or refresh.',
  '无法操作：名称冲突，或操作后没有已设置密码的有效管理员。':
    'Check for duplicate names and keep at least one active admin with a password.',
  '无法更改密码，请确认当前凭据有效且新密码至少有 6 个字符。':
    'Check your credentials and use at least 6 characters for the new password.',
  '无法签发，请检查权限、名称和带时区的未来到期时间。':
    'Check permissions, token name and a future expiration time with a time zone.',
  '无项目管理员权限，无法管理状态。': 'Only project admins can manage statuses.',
  '无项目管理员权限，无法管理自定义字段。': 'Only project admins can manage custom fields.',
  暂不支持批量修改数值类型自定义字段: 'Bulk editing numeric custom fields is unavailable.',
  检查项排序列表必须包含当前工作项的全部检查项且不能重复: 'Include each checklist entry exactly once.',
  此状态仍有活跃工作项使用: 'Active items still use this status.',
  每个类型的每种语义分类须至少保留一个启用状态: 'Keep an enabled status in each category for every item type.',
  每个类型须保留适用且启用的默认未开始状态: 'Each type needs an enabled default To Do status.',
  '活跃项目至少保留一位已设置密码的有效管理员，请先补位后再操作':
    'Assign another active project admin with a password first.',
  流程模板与克隆项目不能同时指定: 'Choose either a workflow template or a project to clone.',
  '流程配置存在冲突，请刷新后重试。': 'Workflow settings changed. Refresh and try again.',
  流转规则仅可包含适用且启用的状态: 'Transitions require applicable, enabled statuses.',
  '状态参数无效，请检查名称、语义分类、颜色和适用类型。': 'Check the status name, category, color and item types.',
  状态排序列表必须包含当前项目的全部状态且不能重复: 'Include each project status exactly once.',
  '登录失败，请检查凭据或稍后再试。': 'Sign-in failed. Check your credentials or try again later.',
  '目标成员不存在或已停用。': 'Member unavailable or disabled.',
  目标迭代不能与当前迭代相同: 'Choose a different sprint.',
  '目标迭代已归档，请选择其他未归档迭代': 'Choose an active sprint.',
  结束日期不能早于开始日期: 'End date must be on or after the start date.',
  '结转参数无效，请检查所选工作项、目标迭代与日期。': 'Check the items, target sprint and dates.',
  自定义字段不存在或不属于当前项目: 'Custom field unavailable in this project.',
  自定义字段排序列表必须包含当前项目的全部字段且不能重复: 'Include each project field exactly once.',
  '自定义字段配置存在冲突，请检查启用数量上限后重试。': 'Check the active field limit and try again.',
  计划开始日期不能晚于截止日期: 'Start date must be on or before the due date.',
  '该工作项存在未归档子任务，预估人天由子任务自动汇总，不可直接修改': 'Estimates are calculated from active subtasks.',
  '该迭代已归档，无法执行结转': 'Archived sprints cannot be rolled over.',
  '该项目暂无有效管理员，请先在工作区管理补位项目管理员后再恢复':
    'Assign an active project admin before restoring this project.',
  '请检查分类型默认状态和活跃工作项。': 'Check default statuses and active items.',
  '请检查自定义字段名称、类型和选项配置。': 'Check the field name, type and options.',
  '请求参数无效，请检查后重试。': 'Check the request and try again.',
  请至少选择一个待结转工作项或勾选归档当前迭代: 'Select items to roll over or archive the current sprint.',
  请输入项目代号以确认删除: 'Enter the project code to confirm deletion.',
  '请选择启用的恢复状态后再恢复。': 'Select an enabled status to restore this item.',
  请选择适用且启用的未开始状态: 'Select an applicable, enabled To Do status.',
  请选择适用于全部所选工作项类型的启用状态: 'Select an enabled status for all selected types.',
  请选择适用于目标类型的启用状态: 'Select an enabled status for the target type.',
  请选择适用于该类型的启用状态: 'Select an enabled status for this type.',
  负责人必须是有效项目成员: 'Select an active project member.',
  '输入无效，请检查内容后重试。': 'Check your input and try again.',
  '输入无效，请检查后重试。': 'Check your input and try again.',
  '输入无效，请检查标题、状态、负责人、排期或预估人天。': 'Check the title, status, assignee, dates and estimate.',
  '输入无效，请选择可用的状态、范围或成员。': 'Select an available status, scope or member.',
  '输入的项目代号不匹配，请核对后重试': 'Project code does not match.',
  '迭代或部分工作项已被修改（如已完成、迁移或归档），未执行结转，请刷新后重试。':
    'Sprint or items changed. Refresh before rolling over.',
  '迭代或部分所选工作项不存在，请刷新后重试。': 'Sprint or selected items unavailable. Refresh and try again.',
  '选择类自定义字段开启必填时，至少需要保留 1 个启用选项':
    'Required selection fields need at least one enabled option.',
  '部分所选工作项的当前状态不适用于目标类型，请指定目标状态': 'Select a target status compatible with the new type.',
  '附件大小不能超过 10 MB': 'Attachments must be 10 MB or smaller.',
  '附件或工作项不存在或不可见。': 'Attachment or item unavailable.',
  附件扩展名与文件内容不匹配: 'File extension does not match its contents.',
  '项目、状态或流程模板不存在或不可见。': 'Project, status or workflow unavailable.',
  '项目已归档，当前为只读状态': 'Archived projects are read-only.',
  '项目已归档，请先恢复后再编辑基本信息': 'Restore the project before editing its details.',
  '项目或状态不存在或不可见。': 'Project or status unavailable.',
  '项目或目标账户不存在或不可见。': 'Project or account unavailable.',
  '项目或自定义字段不存在或不可见。': 'Project or custom field unavailable.',
};
const patterns: [RegExp, string][] = [
  [/^单个工作项最多上传 (.+) 个附件$/u, 'An item can have up to $1 attachments.'],
  [/^单个工作项最多建立 (.+) 条关联$/u, 'An item can have up to $1 links.'],
  [/^字段「(.+)」不能新增已停用的选项$/u, 'Cannot add disabled options to “$1”.'],
  [/^字段「(.+)」不能选择已停用的选项$/u, 'Cannot select disabled options for “$1”.'],
  [/^字段「(.+)」中不存在所选选项$/u, 'Selected option unavailable for “$1”.'],
  [/^字段「(.+)」为单选类型，不支持追加操作$/u, 'Cannot append to single-select field “$1”.'],
  [/^字段「(.+)」仅支持单选选项$/u, 'Choose one option for “$1”.'],
  [/^字段「(.+)」仅支持多选选项$/u, 'Choose multiple options for “$1”.'],
  [/^字段「(.+)」仅支持有效数字$/u, 'Enter a valid number for “$1”.'],
  [/^字段「(.+)」请至少选择一个选项$/u, 'Choose at least one option for “$1”.'],
  [/^必填字段「(.+)」不能为空$/u, '“$1” is required.'],
  [/^必填字段「(.+)」不可清空$/u, '“$1” cannot be cleared.'],
  [/^截止日期不能早于 #(.+) 的计划开始日期（(.+)）$/u, 'Due date cannot precede the start of #$1 ($2).'],
  [/^每个项目最多只能启用 (.+) 个自定义字段$/u, 'A project can have up to $1 enabled custom fields.'],
  [/^状态「(.+)」的语义分类与模板冲突，请先改名$/u, 'Rename “$1” because its category conflicts with the template.'],
  [/^自定义字段「(.+)」已停用，无法修改$/u, '“$1” is disabled.'],
  [/^计划开始日期不能晚于 #(.+) 的截止日期（(.+)）$/u, 'Start date cannot follow the due date of #$1 ($2).'],
];
export function englishError(value: string): string {
  if (Object.hasOwn(errors, value)) return errors[value];
  const label = domainLabel(value, 'en');
  if (label !== value) return label;
  for (const prefix of ['无法停用。', '无法修改状态。']) {
    if (value.startsWith(prefix)) return englishError(prefix) + ' ' + englishError(value.slice(prefix.length));
  }
  for (const prefix of ['当前流转规则不允许流转至此状态，允许的目标状态：', '请填写必填字段：']) {
    if (value.startsWith(prefix))
      return (
        (prefix.startsWith('当前') ? 'Allowed transitions: ' : 'Required fields: ') +
        value
          .slice(prefix.length)
          .split('、')
          .map((x) => domainLabel(x, 'en'))
          .join(', ')
      );
  }
  for (const [pattern, message] of patterns) {
    const match = pattern.exec(value);
    if (match)
      return message.replace(/\$(\d)/g, (_, i) =>
        value.startsWith('必填字段') ? domainLabel(match[i], 'en') : match[i],
      );
  }
  return value;
}
