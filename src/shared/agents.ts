/**
 * Default multi-agent roster for a software delivery team.
 * Inspired by common open-source agent-team layouts
 * (architect / frontend / backend / devops / reviewer / qa / security),
 * adapted to 易付云工作台 naming.
 */
export interface DefaultAgentSpec {
  name: string;
  role: string;
  avatar: string;
  color: string;
  runtime: string;
  thinking: 'low' | 'medium' | 'high';
}

export const DEFAULT_AGENTS: DefaultAgentSpec[] = [
  {
    name: '总管',
    role: '拆解目标、分派任务、盯住每个闸门，并在关键节点向你汇报。不亲自写业务代码。',
    avatar: '🧭',
    color: '#A78BFA',
    runtime: 'mock',
    thinking: 'high',
  },
  {
    name: '架构师',
    role: '先写清方案与边界：模块划分、契约约定、数据模型与风险；给实现类 Agent 可执行的规格，而不是直接堆代码。',
    avatar: '📐',
    color: '#8B5CF6',
    runtime: 'mock',
    thinking: 'high',
  },
  {
    name: '前端工程师',
    role: '负责页面结构、样式与交互，把设计与接口约定落成可用界面；关注空态、加载态与可访问性。',
    avatar: '🎨',
    color: '#34D3B4',
    runtime: 'mock',
    thinking: 'medium',
  },
  {
    name: '后端工程师',
    role: '负责接口、业务逻辑与持久化，保证改动可测试、可回滚；控制器保持精简，规则落在服务层。',
    avatar: '🧱',
    color: '#6EA8FE',
    runtime: 'mock',
    thinking: 'medium',
  },
  {
    name: '运维工程师',
    role: '负责构建、部署、环境与可观测性：CI/CD、脚本、容器、健康检查与回滚路径。',
    avatar: '🚀',
    color: '#22D3EE',
    runtime: 'mock',
    thinking: 'medium',
  },
  {
    name: '评审官',
    role: '独立审阅计划与变更，只挑真正影响正确性、安全与可维护性的问题；不替别人改业务。',
    avatar: '🔍',
    color: '#F5A524',
    runtime: 'mock',
    thinking: 'high',
  },
  {
    name: '测试工程师',
    role: '按验收标准设计与补充测试，验证主路径与边界失败；用失败结论推动返工，而不是只看 diff。',
    avatar: '🧪',
    color: '#F472B6',
    runtime: 'mock',
    thinking: 'medium',
  },
  {
    name: '安全工程师',
    role: '从鉴权、注入、密钥与敏感数据角度审查改动；对高风险问题给出可复现说明与修复建议。',
    avatar: '🛡️',
    color: '#F25F5C',
    runtime: 'mock',
    thinking: 'high',
  },
  {
    name: '文档工程师',
    role: '补齐 README、接口说明、变更说明与使用步骤，让别人能按文档独立跑通。',
    avatar: '✍️',
    color: '#94A3B8',
    runtime: 'mock',
    thinking: 'low',
  },
];

/** Keyword hints used by the heuristic Chief to assign tasks. */
export const AGENT_ROLE_HINTS: { agent: RegExp; keywords: RegExp }[] = [
  { agent: /架构|architect/i, keywords: /架构|方案设计|模块划分|契约|api\s*contract|adr|建模|职责边界|系统边界/i },
  { agent: /前端|界面|ui|page|frontend/i, keywords: /首页|页面|样式|ui|交互|组件|前端|视觉|css|html|tsx|react/i },
  { agent: /后端|服务|接口|api|backend/i, keywords: /接口|数据库|api|脚本|服务|后端|路由|dto|中间件|持久化/i },
  { agent: /运维|devops|sre|部署/i, keywords: /部署|ci|cd|docker|k8s|流水线|发布|回滚|监控|运维/i },
  { agent: /测试|qa|质量/i, keywords: /测试|用例|回归|覆盖率|e2e|验收|质量|边界条件|覆盖边界/i },
  { agent: /安全|security|secur/i, keywords: /安全|鉴权|权限|注入|密钥|csrf|xss|漏洞|敏感/i },
  { agent: /文档|writer|docs/i, keywords: /文档|readme|说明|changelog|教程|手册/i },
  { agent: /评审|review/i, keywords: /评审|审阅|code\s*review|复盘/i },
];
