/**
 * 飞书 API 客户端：发送消息、下载文件、创建文档
 */

const fetch = require('node-fetch');

const FEISHU_APP_ID = process.env.FEISHU_APP_ID || '';
const FEISHU_APP_SECRET = process.env.FEISHU_APP_SECRET || '';

let tenantToken = null;
let tokenExpiry = 0;

async function getTenantToken() {
  if (tenantToken && Date.now() < tokenExpiry) return tenantToken;

  const resp = await fetch('https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ app_id: FEISHU_APP_ID, app_secret: FEISHU_APP_SECRET }),
  });
  if (!resp.ok) throw new Error(`获取 tenant_token 失败: ${resp.status}`);
  const data = await resp.json();
  tenantToken = data.tenant_access_token;
  // 提前 5 分钟过期
  tokenExpiry = Date.now() + (data.expire - 300) * 1000;
  return tenantToken;
}

async function apiHeaders(json = true) {
  const token = await getTenantToken();
  const h = { Authorization: `Bearer ${token}` };
  if (json) h['Content-Type'] = 'application/json';
  return h;
}

/**
 * 发送文本消息
 */
async function sendText(chatId, text) {
  const resp = await fetch('https://open.feishu.cn/open-apis/im/v1/messages?receive_id_type=chat_id', {
    method: 'POST',
    headers: await apiHeaders(),
    body: JSON.stringify({
      receive_id: chatId,
      msg_type: 'text',
      content: JSON.stringify({ text }),
    }),
  });
  return resp.json();
}

/**
 * 下载消息中的文件资源
 * @param {string} messageId - 消息 ID
 * @param {string} fileKey - 文件 key
 * @param {string} fileType - file / image / audio / video / media
 * @returns {Buffer}
 */
async function downloadFile(messageId, fileKey, fileType = 'file') {
  const url = `https://open.feishu.cn/open-apis/im/v1/messages/${messageId}/resources/${fileKey}?type=${fileType}`;
  const resp = await fetch(url, { headers: await apiHeaders(false) });
  if (!resp.ok) throw new Error(`下载文件失败: ${resp.status}`);
  return Buffer.from(await resp.arrayBuffer());
}

/**
 * 创建飞书文档并写入内容，返回文档链接
 * @param {string} title - 文档标题
 * @param {string} content - 纯文本内容（按行分段写入）
 * @returns {{url: string, docId: string}}
 */
async function createDoc(title, content) {
  // 1. 创建文档
  const createResp = await fetch('https://open.feishu.cn/open-apis/docx/v1/documents', {
    method: 'POST',
    headers: await apiHeaders(),
    body: JSON.stringify({ title }),
  });
  if (!createResp.ok) throw new Error(`创建文档失败: ${createResp.status}`);
  const docData = await createResp.json();
  const docId = docData.data.document.document_id;

  // 2. 获取根 block
  const blocksResp = await fetch(`https://open.feishu.cn/open-apis/docx/v1/documents/${docId}/blocks`, {
    headers: await apiHeaders(),
  });
  if (!blocksResp.ok) throw new Error(`获取文档 blocks 失败: ${blocksResp.status}`);
  const blocksData = await blocksResp.json();
  const rootBlockId = blocksData.data.items[0].block_id;

  // 3. 按行写入段落
  const lines = content.split('\n');
  const children = lines.map(line => ({
    block_type: 2,
    text: {
      elements: [{ text_run: { content: line, text_element_style: {} } }],
      style: {},
    },
  }));

  // 分批写入（每批最多 50 个 block）
  for (let i = 0; i < children.length; i += 50) {
    const batch = children.slice(i, i + 50);
    await fetch(`https://open.feishu.cn/open-apis/docx/v1/documents/${docId}/blocks/${rootBlockId}/children`, {
      method: 'POST',
      headers: await apiHeaders(),
      body: JSON.stringify({ children: batch, index: -1 }),
    });
  }

  return { url: `https://feishu.cn/docx/${docId}`, docId };
}

module.exports = { sendText, downloadFile, createDoc };
