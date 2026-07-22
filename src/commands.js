/**
 * 自然语言指令解析：切换模型、切换思考深度、查询状态等
 */

// 思考深度关键词映射
const EFFORT_KEYWORDS = {
  '最高': 'high',
  '高': 'high',
  '深': 'high',
  '强': 'high',
  '中': 'medium',
  '普通': 'medium',
  '低': 'low',
  '弱': 'low',
  '关闭': 'none',
  '不思考': 'none',
  '不用': 'none',
  '关': 'none',
};

// 模型关键词映射
const MODEL_KEYWORDS = {
  'v2.5-pro': 'mimo-v2.5-pro',
  'v2.5 pro': 'mimo-v2.5-pro',
  'pro': 'mimo-v2.5-pro',
  '旗舰': 'mimo-v2.5-pro',
  'v2.5': 'mimo-v2.5',
  '标准': 'mimo-v2.5',
  '基础': 'mimo-v2.5',
  'asr': 'mimo-v2.5-asr',
  '语音': 'mimo-v2.5-asr',
  '识别': 'mimo-v2.5-asr',
};

/**
 * 解析自然语言指令
 * @param {string} text
 * @returns {{action: string, payload?: object} | null}
 */
function parseCommand(text) {
  const t = text.trim().toLowerCase();

  // 帮助
  if (['帮助', 'help', '/help', '？', '?', '使用说明'].includes(t)) {
    return { action: 'help' };
  }

  // 查看当前状态
  if (/(当前|现在|目前).*(模型|设置|配置|状态)/.test(text) || ['状态', '/status'].includes(t)) {
    return { action: 'show_status' };
  }

  // 列出模型
  if (/(模型列表|列出模型|有哪些模型|可用模型|所有模型)/.test(text) || ['models', '/models'].includes(t)) {
    return { action: 'list_models' };
  }

  // 匹配模型和思考深度
  let model = null;
  let effort = null;

  for (const [kw, val] of Object.entries(MODEL_KEYWORDS)) {
    if (t.includes(kw)) { model = val; break; }
  }

  const hasEffortContext = /思考|深度|推理/.test(text);
  for (const [kw, val] of Object.entries(EFFORT_KEYWORDS)) {
    if (hasEffortContext && text.includes(kw)) { effort = val; break; }
  }

  // 切换指令
  if (/(切换|换|改成|更换|用|使用|切到)/.test(text) || model || effort) {
    if (model && effort) return { action: 'switch_both', payload: { model, effort } };
    if (model) return { action: 'switch_model', payload: { model } };
    if (effort) return { action: 'switch_effort', payload: { effort } };
  }

  return null;
}

module.exports = { parseCommand };
