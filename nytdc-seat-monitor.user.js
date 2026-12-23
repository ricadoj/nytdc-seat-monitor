// ==UserScript==
// @name         通达学院通识选修课余量监控
// @namespace    nytdc-seat-monitor
// @version      0.1.5
// @description  监控教务系统通识教学班容量并通知
// @match        *://jwxt.nytdc.edu.cn/jwglxt/xsxk/zzxkyzb_cxZzxkYzbIndex.html*
// @run-at       document-idle
// @sandbox       JavaScript
// @noframes
// @grant        unsafeWindow
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_notification
// @license      Apache-2.0
// ==/UserScript==
// Contains modified work from CodeBoy2006/zfxk-helper, Apache-2.0.
// Upstream commit f136d37108eb23cec09aa872ff03a0176c0b5d98.
// The upstream utilities, mappers and page walker are embedded in a single-file userscript.
(() => {
'use strict';
function bool(value) {
  return value === true || value === 1 || value === '1' || value === 'true';
}

function number(value, fallback = 0) {
  if (value === null || value === undefined || value === '') return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function compact(record) {
  const result = {};
  for (const [key, value] of Object.entries(record)) {
    if (value !== undefined && value !== null && value !== '') {
      result[key] = value;
    }
  }
  return result;
}

function joinCsv(value) {
  return Array.isArray(value) ? value.join(',') : String(value ?? '');
}

function firstDefined(...values) {
  const found = values.find((value) => value !== undefined && value !== null && value !== '');
  return found === undefined && values.length ? values.at(-1) : found;
}

function asArray(value) {
  if (Array.isArray(value)) return value;
  if (value === undefined || value === null) return [];
  return [value];
}

function buildFormBody(data) {
  const body = new URLSearchParams();
  for (const [key, value] of Object.entries(compact(data))) {
    body.set(key, joinCsv(value));
  }
  return body;
}


function parseTeachers(jsxx) {
  if (!jsxx) return [];
  return String(jsxx)
    .replace(/<br\s*\/?>/gi, ';')
    .split(/[;；]+/)
    .filter(Boolean)
    .map((item) => {
      if (!item.includes('/')) {
        const name = item.trim();
        return {
          id: undefined,
          name: name && name !== '--' ? name : undefined,
          title: undefined,
          raw: item
        };
      }
      const [id, name, title] = item.split('/');
      return {
        id: id || undefined,
        name: name && name !== '--' ? name : undefined,
        title: title && title !== '--' ? title : undefined,
        raw: item
      };
    });
}

function mapCourse(row = {}) {
  return {
    courseId: String(firstDefined(row.t_kch_id, row.kch_id, row.courseId, '')),
    courseCode: firstDefined(row.kch, row.courseCode),
    name: String(firstDefined(row.kcmc, row.name, '')),
    credit: number(firstDefined(row.xf, row.credit)),
    typeCode: String(firstDefined(row.kklxdm, row.typeCode, '')),
    typeName: firstDefined(row.kklxmc, row.kclxmc, row.typeName),
    ownershipCode: firstDefined(row.kcgsdm, row.kcgs_id, row.kcgs, row.ownershipCode),
    ownershipName: firstDefined(row.kcgsmc, row.ownershipName, row.courseOwnershipName),
    retake: bool(firstDefined(row.cxbj, row.retake)),
    hasPrerequisiteHint: bool(firstDefined(row.xxkbj, row.hasPrerequisiteHint)),
    recommended: row.sftj === undefined ? undefined : bool(row.sftj),
    raw: row
  };
}

function mapTeachingClass(row = {}) {
  const selectedCount = number(firstDefined(row.yxzrs, row.jxbrs, row.selectedCount));
  const capacity = number(firstDefined(row.jxbrl, row.capacity));
  const full = capacity > 0 && selectedCount >= capacity;

  return {
    classId: String(firstDefined(row.jxb_id, row.classId, '')),
    submitClassId: String(firstDefined(row.do_jxb_id, row.submitClassId, row.jxb_id, '')),
    courseId: String(firstDefined(row.t_kch_id, row.kch_id, row.courseId, '')),
    name: String(firstDefined(row.jxbmc, row.name, '')),
    childClassCount: number(firstDefined(row.jxbzls, row.childClassCount), 1),
    credit: number(firstDefined(row.xf, row.jxbxf, row.credit)),
    selectedCount,
    capacity,
    currentRound: {
      capacity: number(firstDefined(row.blzyl, row.roundCapacity)),
      selected: number(firstDefined(row.blyxrs, row.roundSelected))
    },
    teachers: parseTeachers(row.jsxx),
    scheduleText: firstDefined(row.sksj, row.scheduleText),
    locationText: firstDefined(row.jxdd, row.locationText),
    examText: firstDefined(row.kssj, row.examText),
    campusId: firstDefined(row.xqh_id, row.campusId),
    collegeName: firstDefined(row.kkxymc, row.collegeName),
    ownershipCode: firstDefined(row.kcgsdm, row.kcgs_id, row.kcgs, row.ownershipCode),
    ownershipName: firstDefined(row.kcgsmc, row.ownershipName, row.courseOwnershipName),
    flags: {
      selected: bool(firstDefined(row.sfxz, row.selected)),
      full,
      canSelect: firstDefined(row.sfxkbj, row.canSelect) !== '0',
      canDrop: firstDefined(row.sfktk, row.canDrop) === undefined ? undefined : bool(firstDefined(row.sfktk, row.canDrop)),
      hasTextbook: firstDefined(row.sfydjc, row.hasTextbook) === undefined ? undefined : bool(firstDefined(row.sfydjc, row.hasTextbook)),
      retake: firstDefined(row.cxbj, row.retake) === undefined ? undefined : bool(firstDefined(row.cxbj, row.retake)),
      auxiliary: firstDefined(row.fxbj, row.auxiliary) === undefined ? undefined : bool(firstDefined(row.fxbj, row.auxiliary))
    },
    raw: row
  };
}


const COURSE_PAGE_SPAN = 1000;

const MAX_COURSE_PAGE_REQUESTS = 50;

async function loadAllCoursePages(catalog, query = {}, options = {}) {
  const pageSpan = positiveInteger(options.pageSpan, COURSE_PAGE_SPAN);
  const maxRequests = positiveInteger(options.maxRequests, MAX_COURSE_PAGE_REQUESTS);
  const courses = [];

  for (let index = 0; index < maxRequests; index += 1) {
    const start = index * pageSpan + 1;
    const end = start + pageSpan - 1;
    const pageCourses = await catalog.searchCourses({
      ...query,
      page: {
        ...(query.page ?? {}),
        start,
        size: end
      }
    });

    if (!pageCourses.length) return courses;
    courses.push(...pageCourses);
    if (isPartialCoursePage(pageCourses, pageSpan)) return courses;
  }

  throw new Error(`Course search exceeded ${maxRequests} page requests.`);
}

function isPartialCoursePage(courses, pageSpan) {
  const boundary = coursePageBoundary(courses);
  if (!boundary) return courses.length < pageSpan;
  return boundary.last - boundary.first + 1 < pageSpan;
}

function coursePageBoundary(courses) {
  let first = Infinity;
  let last = -Infinity;

  for (const course of courses) {
    const rowNumber = courseRowNumber(course);
    if (!Number.isFinite(rowNumber)) continue;
    first = Math.min(first, rowNumber);
    last = Math.max(last, rowNumber);
  }

  return first === Infinity ? null : { first, last };
}

function courseRowNumber(course) {
  const value = course?.raw?.kcrow ?? course?.kcrow;
  const rowNumber = Number(value);
  return Number.isFinite(rowNumber) ? rowNumber : NaN;
}

function positiveInteger(value, fallback) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : fallback;
}


const LIST = 'zzxkyzb_cxZzxkYzbPartDisplay.html';
const DETAIL = 'zzxkyzbjk_cxJxbWithKchZzxkYzb.html';
const PREFIX = '/jwglxt/xsxk/';
const KEY = 'nytdc-seat-monitor-v1';
const GAP = 3000;
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const text = (node, selector) => node.querySelector(selector)?.textContent.trim() ?? '';
const code = value => typeof value === 'string' ? value.normalize('NFKC').trim().toUpperCase() : '';
const classCode = value => code(value).replace(/^\([^)]*\)-/, '');

function count(value) {
  if (!/^\d+$/.test(String(value ?? ''))) return null;
  const result = Number(value);
  return Number.isSafeInteger(result) ? result : null;
}

function remaining(row) {
  const capacity = count(row.jxbrl);
  const selected = count(row.yxzrs);
  return capacity > 0 && selected !== null ? Math.max(0, capacity - selected) : null;
}

function parseRows(value, kind) {
  const data = typeof value === 'string' ? JSON.parse(value) : value;
  const rows = kind === LIST ? (data?.tmpList ?? data) : data;
  if ((kind === LIST && data?.flag != null && String(data.flag) !== '1') || !Array.isArray(rows)) {
    throw new Error('查询响应结构异常，请检查登录和选课页面');
  }
  for (const row of rows) {
    const identity = kind === LIST ? (row?.t_kch_id || row?.kch_id) : row?.jxb_id;
    if (typeof identity !== 'string' || !identity.trim()) throw new Error('查询响应缺少课程或教学班编号');
  }
  return rows;
}

function teacherNames(value) {
  const names = [];
  if (typeof value !== 'string') return names;
  for (const entry of value.replace(/<br\s*\/?>/gi, ';').split(/[;；]/)) {
    const fields = entry.split('/');
    const name = (fields.length > 1 ? fields[1] : fields[0]).trim();
    if (name && name !== '--' && !names.includes(name)) names.push(name);
  }
  return names;
}

function matches(target, course, info, label) {
  if (target.course && target.course !== code(course.courseCode)) return false;
  if (target.className && target.className !== classCode(label)) return false;
  if (!target.teacher) return true;
  for (const teacher of info.teachers) if (code(teacher.name) === target.teacher) return true;
  return false;
}

function advance(snapshots, key, value) {
  if (value === null) return false;
  const previous = snapshots.get(key);
  snapshots.set(key, value);
  return value > 0 && !(previous > 0);
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { remaining, parseRows, matches, advance, loadAllCoursePages, LIST, DETAIL, mapCourse, mapTeachingClass, teacherNames };
  return;
}

const page = unsafeWindow;
const recipes = new Map();
const snapshots = new Map();
const states = new Map();
const targets = [];
const savedTargets = GM_getValue(KEY, []);
if (Array.isArray(savedTargets)) {
  for (const saved of savedTargets) {
    if (!saved || typeof saved.id !== 'string') continue;
    const target = { id: saved.id, course: code(saved.course), teacher: code(saved.teacher), className: classCode(saved.className) };
    if (targetLabel(target)) targets.push(target);
  }
}
let active, interval = 120, lastRequest = 0, cooldown = 0, jquery, tap, scope;
const messages = [];
const leaseKey = KEY + '-lease';
const owner = Math.random().toString(36);
let leaseTimer;

function lease() {
  let current;
  try {
    current = JSON.parse(localStorage.getItem(leaseKey) || 'null');
  } catch {
    current = null;
  }
  if (current && current.owner !== owner && current.until > Date.now()) {
    throw new Error('另一个教务标签页正在监控');
  }
  localStorage.setItem(leaseKey, JSON.stringify({ owner, until: Date.now() + 60000 }));
}

function release() {
  clearInterval(leaseTimer);
  try {
    if (JSON.parse(localStorage.getItem(leaseKey) || 'null')?.owner === owner) localStorage.removeItem(leaseKey);
  } catch {}
}

function ensure(signal) {
  signal.throwIfAborted();
  if (scope && ((document.querySelector('#nav_tab li.active')?.id || document.querySelector('#nav_tab li.active a')?.id) !== scope.tab
    || text(document, '#sysj') !== scope.window)) throw new Error('教学类别或轮次变化，请重新开始');
  const end = text(document, '#sysj').match(/\d{4}-\d\d-\d\d \d\d:\d\d:\d\d/g)?.at(-1);
  if (end && Date.now() >= Date.parse(end.replace(' ', 'T') + '+08:00')) throw new Error('当前选课轮次已结束');
}

async function nextRequest(signal) {
  ensure(signal);
  await delay(Math.max(0, lastRequest + GAP - Date.now(), cooldown - Date.now()));
  ensure(signal);
  lease();
  lastRequest = Date.now();
}

function installTap() {
  jquery = page.jQuery;
  if (typeof jquery?.ajaxPrefilter !== 'function') throw new Error('尚未检测到页面查询组件，请刷新后重试');
  if (tap === jquery) return;
  tap = jquery;
  jquery.ajaxPrefilter((options, original, xhr) => {
    if (!active || active.signal.aborted) return;
    let url;
    try {
      url = new URL(options.url, location.href);
    } catch {
      return;
    }
    const kind = url.pathname.slice(PREFIX.length);
    if (url.origin !== location.origin || url.pathname !== PREFIX + kind || ![LIST, DETAIL].includes(kind)
      || String(options.type).toUpperCase() !== 'POST' || typeof options.data !== 'string') return;
    const form = new URLSearchParams(options.data);
    const request = { url, form, pending: true };
    const requestKey = kind === LIST ? LIST : form.get('kch_id');
    if (!requestKey) return;
    recipes.set(requestKey, request);
    xhr.done(value => {
      try {
        const raw = xhr.responseText;
        request.rows = parseRows(typeof raw === 'string' && raw.trim() ? raw : value, kind);
      } catch (error) {
        request.error = error instanceof SyntaxError ? '页面查询未返回有效 JSON，请检查登录或验证提示' : error.message;
      } finally {
        request.pending = false;
      }
    }).fail(() => {
      request.pending = false;
      if (xhr.status === 429) rateLimited(xhr.getResponseHeader('Retry-After'));
      request.error = xhr.status ? '页面查询 HTTP ' + xhr.status : '页面查询中断';
    });
  });
}

function rateLimited(value) {
  const seconds = count(value);
  const specified = seconds === null ? Date.parse(value ?? '') : Date.now() + seconds * 1000;
  cooldown = Math.max(Date.now() + 300000, Number.isFinite(specified) ? specified : 0);
}

async function waitFor(read, signal, message) {
  const deadline = Date.now() + 18000;
  while (Date.now() < deadline) {
    ensure(signal);
    const result = read();
    if (result) return result;
    await delay(100);
  }
  throw new Error(message);
}

function waitForRecipe(key, signal) {
  return waitFor(() => {
    const request = recipes.get(key);
    if (!request || request.pending) return null;
    if (request.error) throw new Error(request.error);
    return request;
  }, signal, '未捕获到新的页面查询，请刷新后重试');
}

async function readFrom(recipe, kind, changes, signal) {
  await nextRequest(signal);
  const body = new URLSearchParams(recipe.form);
  for (const [key, value] of Object.entries(changes)) body.set(key, String(value));
  const deadline = new AbortController();
  const abort = () => deadline.abort();
  signal.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, 15000);
  try {
    const response = await fetch(recipe.url, {
      method: 'POST', credentials: 'same-origin', redirect: 'error', cache: 'no-store',
      headers: { 'X-Requested-With': 'XMLHttpRequest', 'Accept': 'application/json, text/javascript, */*; q=0.01' },
      body, signal: deadline.signal
    });
    if (response.status === 429) {
      rateLimited(response.headers.get('Retry-After'));
      throw new Error('服务器限流，已暂停');
    }
    if (!response.ok) throw new Error('查询 HTTP ' + response.status);
    const data = await response.text();
    ensure(signal);
    return parseRows(data, kind);
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof SyntaxError || error instanceof TypeError || deadline.signal.aborted) {
      throw new Error('查询超时、重定向或响应异常，请确认登录及验证状态');
    }
    throw error;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
  }
}

async function discover(signal) {
  const general = Array.from(document.querySelectorAll('#nav_tab li')).find(li => li.textContent.trim() === '通识选修课');
  const tab = general?.querySelector('a');
  const tabId = general?.id || tab?.id;
  if (!tab || !tabId) throw new Error('未找到通识选修课标签');
  if (document.querySelector('#searchBox [name="searchInput"]')?.value.trim()) throw new Error('请先重置教务页面查询条件');
  recipes.clear();
  await nextRequest(signal);
  if (general.classList.contains('active')) {
    const alternate = Array.from(document.querySelectorAll('#nav_tab li')).find(li => li !== general)?.querySelector('a');
    if (!alternate) throw new Error('请刷新页面重新初始化通识目录');
    alternate.click();
    await waitFor(() => !general.classList.contains('active'), signal, '无法重新初始化通识目录');
    await nextRequest(signal);
    recipes.clear();
  }
  tab.click();
  const list = await waitForRecipe(LIST, signal);
  if (list.form.get('kklxdm') !== '10' || list.form.get('kspage') !== '1'
    || list.form.get('jspage') !== '10' || list.form.get('searchInput')?.trim()) {
    throw new Error('列表上下文与实测通识首批不符，请刷新后重试');
  }
  await waitFor(() => general.classList.contains('active'), signal, '通识选修课标签未激活');
  scope = { tab: tabId, window: text(document, '#sysj') };
  const listContext = list.form.get('xkkz_id');
  if (!listContext || !scope.window) throw new Error('无法确定当前选课轮次');
  const courses = [];
  const observed = new Set();
  const addBatch = request => {
    if (!request.rows.length) throw new Error('课程列表批次为空');
    let added = 0;
    for (const row of request.rows) {
      const course = mapCourse(row);
      const key = course.courseId + ':' + (row.jxb_id || '');
      if (observed.has(key)) continue;
      observed.add(key);
      courses.push(course);
      added += 1;
    }
    if (!added) throw new Error('服务器重复返回同一批课程');
  };
  addBatch(list);
  for (let batch = 1; ; batch += 1) {
    const control = await waitFor(() => {
      const area = document.querySelector('#more');
      if (!area) return null;
      if (document.querySelector('#innerContainer')?.innerText.includes('已到最后')) return { complete: true };
      const link = area.querySelector('a');
      return link?.getClientRects().length && link.textContent.includes('查看更多') ? { link } : null;
    }, signal, '无法确认分页结束，目录完整性未知');
    if (control.complete) break;
    if (batch >= 50) throw new Error('课程分页超过 50 批，目录完整性未知');
    await nextRequest(signal);
    recipes.delete(LIST);
    control.link.click();
    const next = await waitForRecipe(LIST, signal);
    if (next.form.get('xkkz_id') !== listContext || next.form.get('kklxdm') !== '10') {
      throw new Error('后续列表批次不属于当前通识选课轮次');
    }
    addBatch(next);
  }
  const byCourse = new Map();
  for (const course of courses) {
    if (!byCourse.has(course.courseId)) byCourse.set(course.courseId, { ...course, labels: new Map() });
    const item = byCourse.get(course.courseId);
    if (course.raw.jxb_id && course.raw.jxbmc) item.labels.set(course.raw.jxb_id, course.raw.jxbmc);
  }
  log('目录分页完成，共 ' + byCourse.size + ' 门');
  function getDetailTemplate(ready) {
    for (const [key, request] of recipes) {
      if (key === LIST || !request?.form || request.form.get('xkkz_id') !== listContext) continue;
      if (request.error) throw new Error(request.error);
      if (!ready || (!request.pending && request.rows?.length)) return request;
    }
    return null;
  }
  if (!getDetailTemplate(false)) {
    const header = await waitFor(() => document.querySelector('#contentBox .kc_head'), signal, '首屏课程未显示');
    await nextRequest(signal);
    if (!getDetailTemplate(false)) header.click();
  }
  const seed = await waitFor(() => getDetailTemplate(true), signal, '未捕获教学班查询，请先展开首屏任意一门通识课程');
  if (!seed?.form) throw new Error('未能确认教学班请求上下文');
  for (const key of ['xkxnm', 'xkxqm', 'kklxdm', 'xkkz_id']) {
    if (seed.form.get(key) !== list.form.get(key)) throw new Error('教学班查询和列表不属于同一轮次');
  }
  const catalog = [];
  for (const course of byCourse.values()) catalog.push(course);
  return { courses: catalog, seed };
}

function candidate(target, course) {
  if (target.course) return target.course === code(course.courseCode);
  if (!target.className) return true;
  return target.className.startsWith(code(course.courseCode) + '-')
    || Array.from(course.labels.values()).some(label => classCode(label) === target.className);
}

async function inspectCourse(course, seed, signal) {
  const rows = await readFrom(seed, DETAIL, {
    kch_id: course.courseId, cxbj: course.raw.cxbj ?? '0', fxbj: course.raw.fxbj ?? '0'
  }, signal);
  if (!rows.length) throw new Error(course.courseCode + ' 未返回教学班');
  for (const row of rows) {
    if (row.kch_id && row.kch_id !== course.courseId) throw new Error('教学班响应的课程身份不符');
  }
  const found = new Set();
  const observedAt = new Date().toLocaleTimeString();
  for (const row of rows) {
    const info = mapTeachingClass(row);
    const names = teacherNames(row.jsxx);
    info.teachers = names.map(name => ({ name }));
    const label = info.name || course.labels.get(info.classId) || '';
    const matched = [];
    for (const target of targets) if (matches(target, course, info, label)) matched.push(target);
    if (!matched.length) continue;
    const key = [scope.tab, course.courseId, info.classId].join('|');
    const value = remaining(row);
    const teachers = names.join('、') || '教师未公布';
    const title = [course.name, label || '班号未公布', teachers, info.scheduleText || '时间未公布'].join(' · ');
    if (advance(snapshots, key, value)) {
      const message = title + ' · 余 ' + value + ' 个';
      log(message);
      notify('教务余量提醒', message);
    }
    states.set(key, { courseId: course.courseId, title, value, observedAt });
    for (const target of matched) found.add(target.id);
  }
  render();
  return found;
}

async function monitor(controller) {
  const { signal } = controller;
  try {
    installTap();
    lease();
    leaseTimer = setInterval(() => {
      try { lease(); } catch { controller.abort(); }
    }, 15000);
    const { courses, seed } = await discover(signal);
    let candidates = [];
    for (const course of courses) {
      for (const target of targets) {
        if (!candidate(target, course)) continue;
        candidates.push(course);
        break;
      }
    }
    log('目录已加载 ' + courses.length + ' 门，首次查询 ' + candidates.length + ' 门');
    if (!candidates.length) throw new Error('本轮目录未找到目标课程');
    const unresolved = new Set(targets.map(target => target.id));
    let initial = true;
    while (true) {
      const matchedCourses = [];
      for (const course of candidates) {
        status.textContent = '正在检查 ' + course.courseCode + ' ' + course.name;
        const found = await inspectCourse(course, seed, signal);
        for (const id of found) unresolved.delete(id);
        if (found.size) matchedCourses.push(course);
      }
      if (initial) {
        for (const target of targets) if (unresolved.has(target.id)) log('目录中未匹配目标 ' + targetLabel(target));
        if (!matchedCourses.length) throw new Error('本轮未匹配到目标教学班');
        candidates = matchedCourses;
        initial = false;
      }
      status.textContent = '最近一轮完成 ' + new Date().toLocaleTimeString() + ' · ' + interval + ' 秒后复查';
      const until = Date.now() + interval * 1000;
      while (Date.now() < until) {
        ensure(signal);
        await delay(Math.min(1000, until - Date.now()));
      }
    }
  } catch (error) {
    if (!signal.aborted) log(error.message);
    for (const [key, item] of states) states.set(key, { ...item, value: null });
  } finally {
    release();
    recipes.clear();
    scope = null;
    active = null;
    status.textContent = '已暂停';
    render();
  }
}

function targetLabel(target) {
  const labels = [];
  for (const value of [target.course, target.teacher, target.className]) {
    if (typeof value === 'string' && /[^/\s]/.test(value)) labels.push(value);
  }
  return labels.join(' / ');
}

const host = document.createElement('div');
host.style.cssText = 'position:fixed;top:96px;right:50px;z-index:2147483600;width:min(350px,88vw)';
document.body.append(host);
const panel = host.attachShadow({ mode: 'open' });
panel.innerHTML = '<style>:host{font:14px system-ui;color:#163047}details{background:#fff;border:1px solid #9eb8ca;border-radius:10px;box-shadow:0 8px 25px #16304733;max-height:75vh;overflow:auto;padding:11px}summary{cursor:pointer;font-weight:700}form{display:grid;gap:6px;margin:10px 0}input,button{font:inherit;padding:5px 8px}input{min-width:0;border:1px solid #a9bccb;border-radius:4px}button{border:1px solid #9eb8ca;border-radius:4px;background:#eff6fa;cursor:pointer}button:disabled{opacity:.5;cursor:default}ul{padding-left:18px;margin:6px 0;overflow-wrap:anywhere}li{margin:5px 0}li button{margin-left:5px}.open{color:#006837;font-weight:700}p{margin:6px 0}</style>'
  + '<details open><summary>通识选修课余量监控</summary><form><input name="course" aria-label="课程号" placeholder="课程号"><input name="teacher" aria-label="教师姓名" placeholder="教师姓名"><input name="className" aria-label="教学班号" placeholder="教学班号"><button>添加目标</button></form><ul id="targets"></ul><label>复查间隔（秒） <input id="interval" type="number" min="60" max="3600" value="120" style="width:78px"></label><p><button id="start">开始监控</button> <button id="stop">暂停</button> <button id="testNotice">测试通知</button></p><p role="status" id="status">已暂停</p><ul id="states"></ul><details><summary>提醒与异常记录</summary><ul id="events" aria-live="polite"></ul></details></details>';
const element = id => panel.getElementById(id);
const form = panel.querySelector('form');
const status = element('status');

function item(list, message, available = false) {
  const row = document.createElement('li');
  row.textContent = message;
  if (available) row.className = 'open';
  list.append(row);
  return row;
}

function log(message) {
  messages.unshift(new Date().toLocaleTimeString() + ' ' + message);
  messages.splice(30);
  const list = element('events');
  list.replaceChildren();
  for (const entry of messages) item(list, entry);
}

function notify(title, message) {
  try {
    GM_notification({ title, text: message, timeout: 10000 });
  } catch {
    log('无法向 Tampermonkey 提交通知');
  }
}

element('testNotice').onclick = () => {
  log('已请求发送 Windows 测试通知');
  notify('教务监控测试', '这是桌面通知测试，无课程状态改变。');
};

function render() {
  const list = element('targets');
  list.replaceChildren();
  for (const target of targets) {
    const row = item(list, targetLabel(target));
    const remove = document.createElement('button');
    remove.textContent = '删除';
    remove.disabled = Boolean(active);
    remove.onclick = () => {
      const index = targets.findIndex(entry => entry.id === target.id);
      if (index >= 0) targets.splice(index, 1);
      GM_setValue(KEY, targets);
      states.clear();
      snapshots.clear();
      render();
    };
    row.append(remove);
  }
  const results = element('states');
  results.replaceChildren();
  for (const entry of states.values()) {
    const label = entry.value === null ? '未知' : entry.value ? '有余量 ' + entry.value : '已满';
    item(results, entry.title + ' · ' + label + ' · ' + entry.observedAt, entry.value > 0);
  }
  element('start').disabled = Boolean(active) || !targets.length;
  element('stop').disabled = !active;
  element('interval').disabled = Boolean(active);
  form.querySelector('button').disabled = Boolean(active);
}

form.onsubmit = event => {
  event.preventDefault();
  if (active) return;
  const field = name => form.querySelector('input[name=' + name + ']').value;
  const target = { id: Date.now() + '-' + Math.random(), course: code(field('course')),
    teacher: code(field('teacher')), className: classCode(field('className')) };
  if (!targetLabel(target)) return;
  for (const entry of targets) {
    if (entry.course === target.course && entry.teacher === target.teacher && entry.className === target.className) return;
  }
  targets.push(target);
  GM_setValue(KEY, targets);
  for (const input of form.querySelectorAll('input')) input.value = '';
  render();
};
element('start').onclick = () => {
  if (active || !targets.length) return;
  if (Date.now() < cooldown) {
    status.textContent = '限流暂停至 ' + new Date(cooldown).toLocaleTimeString();
    return;
  }
  if (!element('interval').reportValidity()) return;
  interval = count(element('interval').value) ?? 120;
  active = new AbortController();
  status.textContent = '正在加载通识课程目录';
  render();
  void monitor(active);
};
element('stop').onclick = () => {
  status.textContent = '正在暂停';
  active?.abort();
};
window.addEventListener('pagehide', () => { active?.abort(); release(); });
render();
})();





