import { createHash } from 'node:crypto';

export class DeskError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

export function need(ok, code, message) {
  if (!ok) throw new DeskError(code, message);
}

export function shape(value, fields, optional = []) {
  need(value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype, 'structure', '材料必须是 JSON 对象');
  need(fields.every((key) => Object.hasOwn(value, key)) &&
    Object.keys(value).every((key) => fields.includes(key) || optional.includes(key)), 'fields', '材料字段不符合约定');
  return value;
}

export function code(value) {
  need(typeof value === 'string' && /^[a-z][a-z0-9-]{0,63}$/.test(value) &&
    !['constructor', 'prototype'].includes(value), 'identifier', '标识须由小写字母、数字或连字符组成');
  return value;
}

export function whole(value, minimum, maximum) {
  need(Number.isSafeInteger(value) && value >= minimum && value <= maximum, 'integer', '整数超出允许范围');
  return value;
}

export function words(value, maximum = 1024) {
  need(typeof value === 'string' && value === value.trim() && value.length > 0 &&
    Buffer.byteLength(value) <= maximum && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value),
  'text', '文字为空、有控制字符或超出长度');
  return value;
}

export function enumValue(value, options) {
  need(options.includes(value), 'choice', '值不属于可用选项');
  return value;
}

export function list(value, min, max, parse) {
  need(Array.isArray(value) && value.length >= min && value.length <= max, 'list', '列表长度不合规');
  return value.map(parse);
}

export function unique(items) {
  need(new Set(items).size === items.length, 'duplicate', '不能重复列出相同标识');
  return items;
}

export function utc(value) {
  need(typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value),
    'timestamp', '时间须为毫秒精度的 UTC');
  const number = Date.parse(value);
  need(Number.isFinite(number) && new Date(number).toISOString() === value, 'timestamp', 'UTC 时间无效');
  return number;
}

export function iso(milliseconds) {
  return new Date(milliseconds).toISOString();
}

export function interval(startText, endText, earliest, latest, maxLength) {
  const starts = utc(startText);
  const ends = utc(endText);
  need(earliest <= starts && starts < ends && ends <= latest && ends - starts <= maxLength, 'interval', '有效期超出已授权窗口');
  return { starts, ends };
}

export function active(starts, ends, now) {
  return starts <= now && now < ends;
}

export function canonical(value) {
  if (value === null || ['string', 'boolean'].includes(typeof value) || Number.isSafeInteger(value)) {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  need(value && typeof value === 'object' &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value)), 'json_value', '只能对有明确表示的 JSON 数据签署');
  return '{' + Object.keys(value).sort().map((key) => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
}

export function digest(value) {
  return createHash('sha256').update(canonical(value), 'utf8').digest('hex');
}

export function hex(value) {
  need(typeof value === 'string' && /^[a-f0-9]{64}$/.test(value), 'digest', '需要 SHA-256 摘要');
  return value;
}

export function same(left, right) {
  return canonical(left) === canonical(right);
}

export function present(value, message) {
  need(value !== undefined, 'missing', message);
  return value;
}

export function pageInput(raw, size = 50) {
  return {
    after: raw.after === undefined || raw.after === null ? null : code(raw.after),
    limit: raw.limit === undefined ? size : whole(raw.limit, 1, 100),
  };
}
