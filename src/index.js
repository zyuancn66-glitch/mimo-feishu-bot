/**
 * 飞书机器人主服务：接收飞书事件回调，调用小米 MiMo API。
 * 通用 Express 应用，可部署到：腾讯云函数 SCF / Render / Railway / 任意云服务器。
 */

require('dotenv').config();

const express = require('express');
const { parseCommand } = require('./commands');
const mimo = require('./mimo');
const feishu = require('./feishu');

const app = express();
app.use(express.json({ limit: '10mb' }));

const FEISHU_VERIFICATION_TOKEN = process.env.FEISHU_VERIFICATION_TOKEN || '';
const DEFAULT_MODEL = process.env.MIMO_DEFAULT_MODEL || 'mimo-v2.5-pro';
const DEFAULT_EFFORT = process.env.MIMO_DEFAULT_EFFORT || 'none';

// 每用户会话状态：{ open_id: { model, effort, history } }
const userStates = {};

const SYSTEM_PROMPT =
  '你是MiMo（中文名称也是MiMo），是小米公司研发的AI智能助手。你的知识截止日期是2024年12月。';

const HELP_TEXT = `🤖 MiMo 飞书机器人使用指南

【对话】
直接发消息即可与 MiMo 对话，支持多轮上下文。

【切换模型】
• "切换到pro模型" / "用旗舰模型"
• "换成v2.5" / "切到基础模型"

【切换思考深度】
• "思考深度高" / "深度中" / "深度低"
• "关闭思考" / "不思考"

【同时切换】
• "切换到v2.5模型思考深度高"

【模型列表】
• "模型列表" / "有哪些模型"

【当前状态】
• "当前模型" / "状态"

【语音转写】
• 发送音频或视频文件，自动转写为文字
• 转写前说"输出到飞书文档"，结果会生成文档链接
`;

function getState(openId) {
  if (!userStates[openId]) {
    userStates[openId] = {
      model: DEFAULT_MODEL,
      effort: DEFAULT_EFFORT,
      history: [],
    };
  }
  return userStates[openId];
}

// ========== 文本消息处理 ==========
async function handleTextMessage(openId, chatId, text) {
  const state = getState(openId);

  // 1. 指令解析
  const cmd = parseCommand(text);
  if (cmd) {
    const { action, payload } = cmd;
    if (action === 'help') return feishu.sendText(chatId, HELP_TEXT);
    if (action === 'show_status')
      return feishu.sendText(chatId, `当前设置：\n模型：${state.model}\n思考深度：${state.effort}`);
    if (action === 'list_models') {
      try {
        const models = await mimo.listModels();
        return feishu.sendText(chatId, '可用模型列表：\n' + models.join('\n'));
      } catch (e) {
        return feishu.sendText(chatId, `获取模型列表失败：${e.message}`);
      }
    }
    if (action === 'switch_model') {
      state.model = payload.model;
      return feishu.sendText(chatId, `已切换模型：${payload.model}`);
    }
    if (action === 'switch_effort') {
      state.effort = payload.effort;
      return feishu.sendText(chatId, `已切换思考深度：${payload.effort}`);
    }
    if (action === 'switch_both') {
      state.model = payload.model;
      state.effort = payload.effort;
      return feishu.sendText(chatId, `已切换：模型=${payload.model}，思考深度=${payload.effort}`);
    }
  }

  // 2. 普通对话 → MiMo
  try {
    const messages = [{ role: 'system', content: SYSTEM_PROMPT }];
    messages.push(...state.history.slice(-20));
    messages.push({ role: 'user', content: text });

    const { content, reasoning } = await mimo.chat(messages, state.model, state.effort);

    state.history.push({ role: 'user', content: text });
    state.history.push({ role: 'assistant', content });

    let reply = '';
    if (reasoning && state.effort !== 'none') {
      reply += `💭 思考过程：\n${reasoning}\n\n---\n\n`;
    }
    reply += content;
    await feishu.sendText(chatId, reply);
  } catch (e) {
    console.error('对话失败:', e);
    await feishu.sendText(chatId, `调用 MiMo 失败：${e.message}`);
  }
}

// ========== 音视频/文件消息处理 → ASR ==========
async function handleMediaMessage(openId, chatId, messageId, msgType, contentJson) {
  const state = getState(openId);

  try {
    const content = JSON.parse(contentJson);
    const fileKey = content.file_key || content.media_key;
    if (!fileKey) return feishu.sendText(chatId, '无法获取文件，请重新发送。');

    await feishu.sendText(chatId, '⏳ 正在下载文件并转写，请稍候...');

    // 下载文件
    const fileBuffer = await feishu.downloadFile(messageId, fileKey, 'file');

    // 判断扩展名
    let ext = '.bin';
    if (msgType === 'audio') ext = '.ogg';
    else if (msgType === 'video') ext = '.mp4';

    // 视频需要抽取音频——SCF 环境无 ffmpeg，跳过（直接传视频文件给 ASR）
    // 如果 ASR 仅接受音频，需要在外层加 ffmpeg 层
    const filename = `input${ext}`;

    // 调用 MiMo ASR
    const transcript = await mimo.transcribe(fileBuffer, filename);

    // 是否输出到飞书文档
    let wantDoc = false;
    if (state.history.length > 0) {
      const recent = state.history.slice(-2);
      for (const h of recent) {
        if (h.content && h.content.includes('文档')) {
          wantDoc = true;
          break;
        }
      }
    }

    if (wantDoc || transcript.length > 500) {
      const { url } = await feishu.createDoc('MiMo 语音转写结果', transcript);
      await feishu.sendText(chatId, `✅ 转写完成：\n\n${transcript.slice(0, 1000)}\n\n📄 完整文档：${url}`);
    } else {
      await feishu.sendText(chatId, `✅ 转写结果：\n\n${transcript}`);
    }
  } catch (e) {
    console.error('ASR 处理失败:', e);
    await feishu.sendText(chatId, `转写失败：${e.message}`);
  }
}

// ========== 事件分发 ==========
async function processEvent(eventData) {
  try {
    const event = eventData.event || {};
    const message = event.message || {};
    const msgType = message.message_type || '';
    const contentJson = message.content || '{}';
    const chatId = message.chat_id || '';
    const messageId = message.message_id || '';
    const sender = event.sender || {};
    const openId = (sender.sender_id || {}).open_id || '';

    if (msgType === 'text') {
      const content = JSON.parse(contentJson);
      let text = (content.text || '').trim();
      // 去掉 @机器人 前缀
      text = text.replace(/@_user_\d+/g, '').trim();
      await handleTextMessage(openId, chatId, text);
    } else if (['audio', 'video', 'file'].includes(msgType)) {
      await handleMediaMessage(openId, chatId, messageId, msgType, contentJson);
    } else {
      await feishu.sendText(chatId, `暂不支持此消息类型：${msgType}`);
    }
  } catch (e) {
    console.error('事件处理异常:', e);
  }
}

// ========== Express 路由 ==========

app.post('/webhook/event', (req, res) => {
  const data = req.body;
  if (!data) return res.status(400).json({ error: 'invalid json' });

  // URL 验证（飞书添加回调地址时发送）
  if (data.challenge) return res.json({ challenge: data.challenge });

  // token 验证
  const token = (data.header || {}).token || '';
  if (FEISHU_VERIFICATION_TOKEN && token !== FEISHU_VERIFICATION_TOKEN) {
    return res.status(403).json({ error: 'invalid token' });
  }

  // 异步处理，立即返回 200（飞书要求 3 秒内响应）
  processEvent(data).catch(console.error);
  return res.json({ code: 0 });
});

app.get('/health', (req, res) => res.json({ status: 'ok' }));

// ========== 启动 ==========
const port = process.env.PORT || 8080;
if (require.main === module) {
  app.listen(port, () => console.log(`MiMo 飞书机器人启动，端口 ${port}`));
}

// 导出 app 供 SCF Web 函数 / Vercel 等平台使用
module.exports = app;
