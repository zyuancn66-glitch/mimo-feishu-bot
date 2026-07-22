/**
 * 小米 MiMo API 客户端：对话、模型列表、ASR
 */

const fetch = require('node-fetch');

const MIMO_BASE_URL = process.env.MIMO_BASE_URL || 'https://api.xiaomimimo.com/v1';
const MIMO_API_KEY = process.env.MIMO_API_KEY || '';

function headers() {
  return {
    Authorization: `Bearer ${MIMO_API_KEY}`,
    'Content-Type': 'application/json',
  };
}

/**
 * 拉取可用模型列表（OpenAI 兼容 GET /v1/models）
 */
async function listModels() {
  const resp = await fetch(`${MIMO_BASE_URL}/models`, { headers: headers() });
  if (!resp.ok) throw new Error(`MiMo models API ${resp.status}: ${await resp.text()}`);
  const data = await resp.json();
  return (data.data || []).map(m => m.id);
}

/**
 * 调用 MiMo 对话接口（OpenAI 兼容 POST /v1/chat/completions）
 * @param {Array} messages - 消息数组
 * @param {string} model - 模型 ID
 * @param {string} effort - 思考深度: none / low / medium / high
 * @returns {{content: string, reasoning: string}}
 */
async function chat(messages, model, effort = 'none') {
  const body = {
    model,
    messages,
    max_completion_tokens: 4096,
    stream: false,
  };

  // 思考深度控制
  if (effort && effort !== 'none') {
    body.reasoning = { effort };
  } else {
    body.reasoning = { effort: 'none' };
  }

  const resp = await fetch(`${MIMO_BASE_URL}/chat/completions`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify(body),
  });
  if (!resp.ok) throw new Error(`MiMo chat API ${resp.status}: ${await resp.text()}`);
  const data = await resp.json();
  const msg = data.choices[0].message;
  return {
    content: msg.content || '',
    reasoning: msg.reasoning_content || '',
  };
}

/**
 * 调用 MiMo ASR 接口进行音视频转文字
 * @param {Buffer} fileBuffer - 文件内容
 * @param {string} filename - 文件名
 * @param {string} model - ASR 模型名称
 * @returns {string} 转写文本
 */
async function transcribe(fileBuffer, filename, model) {
  const asrModel = model || process.env.MIMO_ASR_MODEL || 'mimo-v2.5-asr';
  const asrEndpoint = process.env.MIMO_ASR_ENDPOINT || '/audio/transcriptions';
  const url = `${MIMO_BASE_URL}${asrEndpoint}`;

  const FormData = require('form-data');
  const form = new FormData();
  form.append('file', fileBuffer, filename);
  form.append('model', asrModel);

  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${MIMO_API_KEY}`,
      ...form.getHeaders(),
    },
    body: form,
  });
  if (!resp.ok) throw new Error(`MiMo ASR API ${resp.status}: ${await resp.text()}`);
  const result = await resp.json();
  return result.text || JSON.stringify(result);
}

module.exports = { listModels, chat, transcribe };
