#!/usr/bin/env node
/**
 * Fund Query Script
 * 查询场外基金（公募基金）的实时估值、历史净值和基本信息。
 * 使用天天基金（东方财富）公开 API。
 *
 * 用法:
 *   node fund_query.js <fund_code> [command]
 *
 * 参数:
 *   fund_code: 6位基金代码，如 005827, 110022
 *   command:   查询命令
 *              - estimate 或不传: 实时估值（默认）
 *              - info: 基金基本信息
 *              - history: 历史净值
 *
 * 示例:
 *   node fund_query.js 005827
 *   node fund_query.js 005827 info
 *   node fund_query.js 005827 history
 */

'use strict';

const fetch = require('node-fetch');

// 输入校验：基金代码必须是6位数字
const VALID_CODE_PATTERN = /^\d{6}$/;

/**
 * 校验基金代码。返回 null 表示合法，否则返回错误信息。
 */
function validateCode(code) {
  if (!VALID_CODE_PATTERN.test(code)) {
    return `非法的基金代码 '${code}'。基金代码必须是6位数字。`;
  }
  return null;
}

const DEFAULT_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
  'Referer': 'http://fund.eastmoney.com/',
};

/**
 * 获取 JSONP 响应内容
 */
async function fetchJsonp(url) {
  const res = await fetch(url, { headers: DEFAULT_HEADERS, timeout: 10000 });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

/**
 * 解析 JSONP 响应为 JSON 对象
 */
function parseJsonp(jsonpStr) {
  const match = jsonpStr.match(/\((.+)\)/s);
  if (match) {
    try {
      return JSON.parse(match[1]);
    } catch (_) {
      return null;
    }
  }
  return null;
}

/**
 * 查询实时估值
 */
async function getEstimate(fundCode) {
  const url = `http://fundgz.1234567.com.cn/js/${fundCode}.js`;
  try {
    const raw = await fetchJsonp(url);
    const data = parseJsonp(raw);

    if (!data) {
      return { status: 'error', message: `未找到基金 ${fundCode}，请检查代码是否正确` };
    }

    return {
      status: 'success',
      code: data.fundcode || fundCode,
      name: data.name || '',
      estimate_time: data.gztime || '',
      estimate_value: parseFloat(data.gsz || 0),
      estimate_change_pct: parseFloat(data.gszzl || 0),
      nav_date: data.jzrq || '',
      nav_value: parseFloat(data.dwjz || 0),
    };
  } catch (e) {
    return { status: 'error', message: `网络请求失败: ${e.message}` };
  }
}

/**
 * 查询基金基本信息
 */
async function getInfo(fundCode) {
  const url = `http://fund.eastmoney.com/pingzhongdata/${fundCode}.js`;
  try {
    const raw = await fetchJsonp(url);

    function extractVar(name) {
      const m = raw.match(new RegExp(`var\\s+${name}\\s*=\\s*"([^"]*)"`));
      return m ? m[1] : '';
    }
    function extractNum(name) {
      const m = raw.match(new RegExp(`var\\s+${name}\\s*=\\s*([\\d.]+)`));
      return m ? parseFloat(m[1]) : 0;
    }

    return {
      status: 'success',
      code: fundCode,
      name: extractVar('fS_name'),
      type: extractVar('fS_code'),
      establish_date: extractVar('fS_establishment'),
      scale: extractNum('fS_scale'),
    };
  } catch (e) {
    // 降级：从估值接口获取基本信息
    const estimate = await getEstimate(fundCode);
    if (estimate.status === 'success') {
      return {
        status: 'success',
        code: fundCode,
        name: estimate.name || '',
        type: '未知',
        establish_date: '未知',
        scale: 0,
      };
    }
    return { status: 'error', message: e.message };
  }
}

/**
 * 查询历史净值
 */
async function getHistory(fundCode, pageSize = 10) {
  const url = `http://api.fund.eastmoney.com/f10/lsjz?fundCode=${fundCode}&pageIndex=1&pageSize=${pageSize}`;
  try {
    const res = await fetch(url, { headers: DEFAULT_HEADERS, timeout: 10000 });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();

    if (data.ErrCode !== 0) {
      return { status: 'error', message: data.ErrMsg || '查询失败' };
    }

    const records = (data.Data && data.Data.LSJZList) || [];
    const history = records.map(r => ({
      date: r.FSRQ || '',
      nav: parseFloat(r.DWJZ || 0),
      acc_nav: parseFloat(r.LJJZ || 0),
      change_pct: r.JZZZL ? parseFloat(r.JZZZL) : 0,
    }));

    return { status: 'success', code: fundCode, count: history.length, history };
  } catch (e) {
    return { status: 'error', message: `网络请求失败: ${e.message}` };
  }
}

// ─── 格式化输出 ────────────────────────────────────────────────────────────────

function formatEstimate(data) {
  if (data.status !== 'success') return `❌ ${data.message || '查询失败'}`;
  const arrow = data.estimate_change_pct >= 0 ? '↑' : '↓';
  return `📊 **${data.name}**（${data.code}）

💰 实时估值：${data.estimate_value.toFixed(4)} 元 | 📈 涨跌幅：${data.estimate_change_pct.toFixed(2)}% ${arrow}
📅 估值时间：${data.estimate_time}
📊 昨日净值：${data.nav_value.toFixed(4)} 元（${data.nav_date}）`;
}

function formatInfo(data) {
  if (data.status !== 'success') return `❌ ${data.message || '查询失败'}`;
  const scaleText = data.scale > 0 ? `${data.scale.toFixed(2)} 亿元` : '未知';
  return `📊 **${data.name}**（${data.code}）

📋 基金类型：${data.type || '未知'}
📅 成立日期：${data.establish_date || '未知'}
💰 基金规模：${scaleText}`;
}

function formatHistory(data) {
  if (data.status !== 'success') return `❌ ${data.message || '查询失败'}`;
  const lines = [`📊 **基金 ${data.code} 历史净值**（最近 ${data.count} 条）\n`];
  lines.push('```');
  lines.push('日期          单位净值    累计净值    涨跌幅');
  lines.push('-'.repeat(45));
  for (const h of data.history) {
    const arrow = h.change_pct >= 0 ? '↑' : '↓';
    const sign = h.change_pct >= 0 ? '+' : '';
    lines.push(
      `${h.date}    ${h.nav.toFixed(4)}    ${h.acc_nav.toFixed(4)}    ${sign}${h.change_pct.toFixed(2)}% ${arrow}`
    );
  }
  lines.push('```');
  return lines.join('\n');
}

// ─── 主入口 ────────────────────────────────────────────────────────────────────

async function main() {
  const args = process.argv.slice(2);

  if (args.length < 1) {
    console.log(JSON.stringify({
      status: 'error',
      message: '用法: node fund_query.js <fund_code> [estimate|info|history]',
    }, null, 2));
    process.exit(1);
  }

  const fundCode = args[0].trim();
  const command = (args[1] || 'estimate').trim().toLowerCase();

  const validationError = validateCode(fundCode);
  if (validationError) {
    console.log(JSON.stringify({ status: 'error', message: validationError }, null, 2));
    process.exit(1);
  }

  let result;
  if (command === 'estimate') {
    result = await getEstimate(fundCode);
    console.log(formatEstimate(result));
  } else if (command === 'info') {
    result = await getInfo(fundCode);
    console.log(formatInfo(result));
  } else if (command === 'history') {
    result = await getHistory(fundCode);
    console.log(formatHistory(result));
  } else {
    console.log(JSON.stringify({
      status: 'error',
      message: `未知命令 '${command}'。支持: estimate, info, history`,
    }, null, 2));
    process.exit(1);
  }

  if (result && result.status !== 'success') {
    process.exit(1);
  }
}

main().catch(e => {
  console.error(`❌ 未预期的错误: ${e.message}`);
  process.exit(1);
});
