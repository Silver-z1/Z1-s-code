/**
 * 运行时配置：所有环境相关的值都从环境变量读取，不在代码里硬编码。
 *
 *   ROOM_ID                   必填，主播的 B 站直播间号（1–12 位数字）
 *   AUTH_PEPPER               必填，密码/答案摘要用的 pepper（建议 wrangler secret put）
 *   SITE_NAME                 可选，站点名（默认 StreamerConnect）
 *   SITE_HOST                 可选，页面上展示的域名（默认“你的域名”）
 *   ALLOW_VIEWER_REGISTRATION 可选，设为 0 则关闭观众注册
 *
 * 正式版首次访问会用 ROOM_ID 自动创建唯一主播账号：
 * 用户名 = ROOM_ID，初始密码 / 安全问题答案见 README。
 */

export function configFromEnv(env = {}) {
  const text = (value, fallback = '') => String(value ?? fallback).trim();
  return {
    roomId: text(env.ROOM_ID),
    siteName: text(env.SITE_NAME, 'StreamerConnect') || 'StreamerConnect',
    siteHost: text(env.SITE_HOST, '你的域名') || '你的域名',
    allowViewerRegistration: text(env.ALLOW_VIEWER_REGISTRATION, '1') !== '0'
  };
}

export function isConfigured(config) {
  return Boolean(config.roomId);
}
