/**
 * PARC VE Portal (pages/ve-portal.html)
 *
 * One page, four levels (Overlord is above Admin; roles follow the PARC
 * Telegram chats, see ve_portal.gs):
 *   VE         session workspace: stopwatch, score, notes, reader scripts.
 *              Starting the stopwatch and saving a result are reported to
 *              the Team Lead.
 *   Team Lead  + Session Board (every applicant's time, score and result for a
 *              session, with flags and a Verify step) and the PARC Phonebook.
 *   Admin      + VE Manifest (add, edit, deactivate VEs, roles, PINs,
 *              accreditation dates, exceptions) and VE Page-Out.
 *
 * An applicant's FRN and PIN: Team Leads and up see them on the schedule. A
 * VE gets them only for the applicant they Load (exam.ids, today's bookings
 * only, every lookup logged).
 *
 * Data goes through one function, call(action, data). With data-api set on
 * <main> it posts to the Google Apps Script web app (apps-script/Code.gs),
 * which checks the signed-in VE's role on every request. With data-api empty
 * the page runs in demo mode on sample data in this browser.
 *
 * Hiding tabs here is convenience, not security: the server decides what
 * each role may read and change.
 */
(function () {
  'use strict';

  /* Panels can be popped out into their own window, so look there too. */
  var popWins = [];
  function docs() { return [document].concat(popWins.map(function (w) { try { return w.document; } catch (e) { return null; } }).filter(Boolean)); }
  var $ = function (id) {
    var e = document.getElementById(id);
    for (var i = 0; !e && i < popWins.length; i++) { try { e = popWins[i].document.getElementById(id); } catch (x) {} }
    return e;
  };
  function qsa(sel) { return docs().reduce(function (a, d) { return a.concat(Array.prototype.slice.call(d.querySelectorAll(sel))); }, []); }
  function qs(sel) { return qsa(sel)[0] || null; }
  var main = $('main');
  if (!main) return;

  var API = (main.getAttribute('data-api') || '').trim();
  var DEMO = !API;
  // Super Admin (owner, 2026-12-15; was "Admin Plus"): every Overlord function; the Overlord keeps the highest override authority.
  var ROLES = ['VE', 'Team Lead', 'Admin', 'Super Admin', 'Overlord'];
  /*
   * One place for who can do what (owner, 2026-12-15): each feature names the lowest role that has it,
   * and every role above has it too. The server (Code.gs PERMS) holds the same list and enforces it.
   */
  var PERMS = {
    'lead': 'Team Lead', 'setup.set': 'Team Lead', 'setup.lock': 'Admin',
    'exam.complete': 'Team Lead', 'exam.forcestop': 'Team Lead', 'room.help': 'Team Lead',
    'exam.correct': 'Team Lead', 'disposition': 'Team Lead', 'move': 'Admin', 'evict': 'Admin',
    'fx.zip': 'Admin', 'fx.popcorn': 'Admin', 'rooms.status': 'Admin', 'age.delete': 'Super Admin',   // 2026-12-15
    'admin': 'Admin', 've.stop': 'Admin', 'exam.repeatKT': 'Admin', 'exam.override.admin': 'Admin',
    'superadmin': 'Super Admin', 'rooms.set': 'Super Admin', 'rooms.move': 'Super Admin', 'rooms.readyClear': 'Super Admin',
    'roles.manage': 'Super Admin', 've.password': 'Super Admin', 'history': 'Super Admin', 'exam.override.superadmin': 'Super Admin',
    'layout.main': 'Super Admin', 'alarm.brief': 'Super Admin',
    'exam.override.any': 'Overlord'
  };
  var ROLE_ALIAS = { 'Admin Plus': 'Super Admin' };
  var ROLE_SCREENS = { tl: 'Team Lead', ad: 'Admin', sa: 'Super Admin', ol: 'Overlord' };   // Screen list: role screens
  /* LOCK SET (2026-12-15): a lock yields to the person who set it, any higher role, and any Overlord. */
  function lockYields(lk) { return !lk || lk.by === me.call || me.role === 'Overlord' || rank(me.role) > rank(ROLE_ALIAS[lk.role] || lk.role); }
  function lockedText(lk) {
    return 'This function has been manually locked by ' + (lk.name || lk.by) + ' (' + lk.by + ', ' + lk.role + '), whose administrative role has ' +
      'higher precedence than yours. You cannot change this setting unless the lock is released or an authorized higher-level user overrides it.';
  }
  /*
   * Exam eligibility (owner, 2026-12-15); the same rules as examElig_ in Code.gs, which is what enforces them.
   * hist: finished results for the applicant, oldest first. booked: the exams on the booking.
   */
  var COURTESY_SECS = 600, COURTESY_SCORE = 30;   // 10:00 or less, and MORE than 30
  function eligCalc(hist, booked, date, slot, role) {
    var out = {}, mm = function (x) { return fmtDur(x); };
    var here = function (code) { return hist.filter(function (h) { return h.exam === code && h.date === date && (!slot || h.slot === slot); }).pop(); };
    var ktPass = hist.filter(function (h) { return h.exam === 'KT' && h.passed; }).pop();
    if (booked.length && booked.indexOf('KT') < 0 && booked.some(function (x) { return x === 'AG' || x === 'AE'; }))
      out.KT = { ok: false, need: 'Admin', why: 'Booked for ' + booked.join(' + ') + ', not KT', verbal: false };
    else if (ktPass) out.KT = { ok: false, need: 'Admin', why: 'Already passed KT (' + ktPass.score + '/' + ktPass.out + ' on ' + ktPass.date + ')', verbal: false, prev: ktPass };
    else out.KT = { ok: true, need: null, why: hist.some(function (h) { return h.exam === 'KT'; }) ? 'Retake after a fail' : 'First KT', verbal: false };
    [['AG', 'KT'], ['AE', 'AG']].forEach(function (p) {
      var code = p[0], from = p[1];
      // The "studied and prepared" question is only for an applicant who has already taken an exam in
      // this session and is asking to go on to the next one (owner, 2026-12-16).
      var prev = here(from);
      if (booked.indexOf(code) >= 0) { out[code] = { ok: true, need: null, why: 'Booked for ' + code, verbal: !!prev }; return; }
      if (!prev) { out[code] = { ok: false, need: 'Overlord', why: 'Not booked for ' + code + ', and no ' + from + ' in this session', verbal: false }; return; }
      var res = from + ' ' + mm(prev.secs) + ', ' + prev.score + '/' + prev.out;
      if (prev.secs > 0 && prev.secs <= COURTESY_SECS && prev.score > COURTESY_SCORE) out[code] = { ok: true, need: null, courtesy: true, why: 'Courtesy proceed: ' + res, verbal: true, prev: prev };
      else if (prev.secs > 0 && prev.secs < 900 && prev.score > 28) out[code] = { ok: false, need: 'Admin', why: 'Courtesy not met (' + res + '); Admin may allow (under 15:00 and over 28)', verbal: true, prev: prev };
      else if (prev.passed && prev.secs > 0 && prev.secs < 1800) out[code] = { ok: false, need: 'Super Admin', why: 'Courtesy not met (' + res + '); Super Admin may allow (passed, under 30:00)', verbal: true, prev: prev };
      else out[code] = { ok: false, need: 'Overlord', why: 'Courtesy not met (' + res + '); only an Overlord may allow it', verbal: true, prev: prev };
    });
    Object.keys(out).forEach(function (k) { out[k].canOverride = !out[k].ok && rank(role) >= rank(out[k].need); });
    return out;
  }
  function demoCanMove(db, date, slot) {
    if (can('move')) return true;
    var t = db.sessionVes.filter(function (x) { return x.call === me.call && x.date === date && vSlot(x.slot) === vSlot(slot) && !x.absent; }).pop();
    return !!t && funcList(t.func).some(function (f) { return f === 'ZOOM' || f === 'ADMN' || f === 'ASET'; });
  }
  function demoOfficial(db, rec) {
    var t = db.sessionVes.filter(function (x) { return x.call === me.call && x.date === rec.date && vSlot(x.slot) === vSlot(rec.slot) && !x.absent; }).pop();
    var hasTime = !!t && funcList(t.func).indexOf('TIME') >= 0, mine = t && /^RM\d{1,2}$/.test(t.room || '') ? 'R' + t.room.slice(2) : '';
    var b = db.bookings.filter(function (x) { return x.id === rec.bookingId; })[0], w = b ? demoWhere(db, b) : null, theirs = w && w.room ? w.room : '';
    if (!hasTime) return { ok: false, why: 'your VE task is not TIME' };
    if (!theirs) return { ok: false, why: 'the applicant has not been moved to a room' };
    if (theirs !== mine) return { ok: false, why: 'the applicant is in ' + theirs + ', you are in ' + (mine || 'no room') };
    return { ok: true };
  }
  function demoHistory(db, r) {
    var nm = normName(r.applicant);
    return db.results.filter(function (x) {
      if (x.status === 'Reset' || x.score == null || x.score === '' || x.status === 'In progress') return false;
      return (r.bookingId && x.bookingId === r.bookingId) || (nm && normName(x.applicant) === nm);
    }).map(function (x) {
      return { exam: x.exam, score: +x.score, out: +x.out, secs: +x.elapsed || 0, passed: +x.score >= EXAMS[x.exam].pass, date: x.date, slot: x.slot, started: x.started };
    }).sort(function (a, b) { return a.started < b.started ? -1 : 1; });
  }
  function can(feature, role) {
    var r = role || (me && me.role);
    return !!r && ROLES.indexOf(ROLE_ALIAS[r] || r) >= ROLES.indexOf(PERMS[feature]);
  }
  var EXAMS = {
    KT: { name: 'Technician', out: 35, pass: 26 },
    AG: { name: 'General', out: 35, pass: 26 },
    AE: { name: 'Extra', out: 50, pass: 37 }
  };
  /* PARC session codes. sessionFor() picks one from a booking's start time in
     Central time; the rules are listed there. */
  var SESSIONS = [
    ['GM', 'Morning'], ['MB', 'Midday Noon'], ['TW', 'Evening (Tue/Wed)'], ['SS', 'Weekend (Sat AM, Sun PM)'],
    ['LN', 'Late Night'], ['WN', 'Very Late Night'], ['VC', 'Vampire Crew'], ['XP', 'Special']
  ];
  /* Retired codes: MJ and MK are MB (2026-12-11); Special is XP (2026-12-13),
     was XS from 2026-12-11 and SP before. Older records and saved settings are
     read as the new code. */
  var SESSION_ALIAS = { MJ: 'MB', MK: 'MB', SP: 'XP', XS: 'XP' };
  function slotCode(code) { return SESSION_ALIAS[code] || code || ''; }
  /* SQ: how the applicant found PARC. Alphabetical, Other last; Other's code is
     whatever the VE types, stored as "OTHER:<text>". */
  var SQ = [['ARRL', 'ARRL'], ['HRP', 'Ham Radio Prep'], ['HS', 'Hamstudy.org'], ['ONL', 'Online Search'],
            ['REF', 'Referral'], ['RPT', 'Repeat Applicant']];
  function sqText(v) { v = String(v || ''); return v.indexOf('OTHER:') === 0 ? v.slice(6) : v; }
  function sqValid(v) { v = String(v || ''); return SQ.some(function (x) { return x[0] === v; }) || /^OTHER:\S/.test(v); }
  var SESSION_NAME = {};
  SESSIONS.forEach(function (s) { SESSION_NAME[s[0]] = s[1]; });

  /* Main Room Setup (Pre-Load). A booking's setup is every SET on it, oldest first. */
  var SETUP_CODE = { F: 'Foxtrot', I: 'India', R: 'Romeo', S: 'Sierra', D: 'Delta' };
  var TROUBLE = { T: 'Technical setup issues', TT: 'Technically challenged', TTA: 'Tech challenged with attitude',
    TTTA: 'Severely technically challenged', TATA: 'Know it all' };
  /** Domestic and International, short: USA and INTL. */
  function originShort(d) { return d.origin === 'F' ? 'INTL' : 'USA'; }
  function troubleChip(d) {
    if (!d.trouble) return '';
    return '<span class="vp-su-chip vp-su-chip--trouble" title="' + esc(TROUBLE[d.trouble] + (d.troubleNote ? ': ' + d.troubleNote : '')) + '">⚑ ' + esc(d.trouble) + '</span>';
  }
  function suLatest(b) { var l = b && b.setup; return l && l.length ? l[l.length - 1] : null; }
  function suName(d) { return d ? [d.first, d.middle, d.last, d.suffix].filter(Boolean).join(' ') : ''; }
  function splitName(full) {
    var t = String(full || '').trim().split(/\s+/).filter(Boolean), suffix = '';
    if (t.length > 2 && /^(jr|sr|ii|iii|iv|v|vi)\.?$/i.test(t[t.length - 1])) suffix = t.pop();
    else if (t.length > 1 && /,$/.test(t[t.length - 2]) && /^(jr|sr|ii|iii|iv|v|vi)\.?$/i.test(t[t.length - 1])) { suffix = t.pop(); t[t.length - 1] = t[t.length - 1].replace(/,$/, ''); }
    return { first: t[0] || '', middle: t.length > 2 ? t.slice(1, -1).join(' ') : '', last: t.length > 1 ? t[t.length - 1] : '', suffix: suffix };
  }
  /** Small chips for what was set: room and Mode, status code, USA or INTL, trouble, VEC, HandiHam, applicant status, a note. */
  /*
   * done: the exam is finished, so where they are, the Setup Status and the applicant
   * status ("Testing") no longer apply and are left off (owner, 2026-12-11).
   */
  function suChips(su, done, sess) {
    if (!su) return '';
    var d = Object.assign({}, su.data || {}), c = [];
    if (sess) c.push(sessChip(sess));
    if (done) { delete d.aroom; delete d.aphase; delete d.code; delete d.astatus; }
    if (d.aroom || d.aphase) c.push('<span class="vp-su-chip vp-su-chip--room" title="Where the applicant is">' + esc([d.aroom, d.aphase].filter(Boolean).join(' · ')) + '</span>');
    if (d.code) c.push('<span class="vp-su-chip vp-su-chip--code" title="Setup Status: ' + esc(SETUP_CODE[d.code] || '') + '">' + esc(d.code) + '</span>');
    c.push('<span class="vp-su-chip" title="' + (d.origin === 'F' ? 'International' : 'Domestic') + '">' + originShort(d) + '</span>');
    if (d.trouble) c.push(troubleChip(d));
    if (d.vec && d.vec !== 'ARRL') c.push('<span class="vp-su-chip">' + esc(d.vec === 'Other' ? (d.vecOther || 'Other VEC') : d.vec) + '</span>');
    if (d.handiham) c.push('<span class="vp-su-chip vp-su-chip--handi">HandiHam' + (d.handi ? ' · ' + esc(d.handi) : '') + '</span>');
    if (d.audio2) c.push('<span class="vp-su-chip vp-su-chip--handi" title="2nd device for audio">2nd Dev Audio</span>');
    if (d.astatus && d.astatus !== 'Scheduled') c.push('<span class="vp-su-chip vp-su-chip--st">' + esc(d.astatus) + '</span>');
    if (d.notes) c.push('<span class="vp-su-chip vp-su-chip--note" title="' + esc(d.notes) + '">⚠ Note</span>');
    return c.join(' ');
  }
  function sessionLabel(code) { return SESSION_NAME[code] ? code + ' · ' + SESSION_NAME[code] : /^X[A-Z]$/.test(code || '') ? code + ' · ' + (CODE_NAME[code] || 'Special') : (code || ''); }
  /** For VEs every Special (XA, XB, XC…) is XP: a VE checked in to XP covers them all (owner, 2026-12-15). */
  function vKey(k) { return String(k || '').replace(/\|X[A-Z]$/, '|XP'); }   // date|XA -> date|XP for the session's VEs
  function vSlot(c) { c = String(c || '').toUpperCase(); return /^X[A-Z]$/.test(c) ? 'XP' : c; }
  /* Owner, 2026-12-15: outside the named hours a booking's code says which Calendly calendar
     it was booked on (XA for calendar A, XS for Short Notice, ...), and every booking shows its
     calendar beside the code: "GM · A". The bot's Calendars tab says which (portal_calendars.py);
     a booking it has not seen yet shows its session alone. The session (b.session) stays XP for
     every Special: VEs check in, rooms and results work as before. */
  var CODE_NAME = { XA: 'Calendar A', XB: 'Calendar B', XC: 'Calendar C (Midnight)', XD: 'Calendar D',
    XS: 'Short Notice (calendar E)', XF: 'Calendar F', XT: 'Calendar S', XX: 'An X calendar', XY: 'YOUTH ONLY',
    XZ: 'ZZ HamStudy', XH: 'YGM', XG: 'Good Morning Team', XM: 'Mid-Day Exams', XO: 'Mid-Day Group (Noon)',
    XN: 'ANY-EXAM', XI: 'HandiHam (accessible testing)', XP: 'Special' };
  function bookingCode(b) { return b.code || b.session || ''; }
  function bookingTitle(b) {
    var code = bookingCode(b), name = SESSION_NAME[code] || CODE_NAME[code] || '';
    return [code + (name ? ' · ' + name : ''), b.cal ? 'Calendly calendar ' + b.cal : ''].filter(Boolean).join(' · ');
  }
  /** The code under the time in Session Applicants, with the calendar: "XA · A". */
  function codeTag(b) {
    return '<span class="vp-code-tag vp-time-code" title="' + esc(bookingTitle(b)) + '">' + esc(bookingCode(b)) +
      (b.cal ? '<span class="vp-cal"> · ' + esc(b.cal) + '</span>' : '') + '</span>';
  }
  /** The same, as a chip (the Applicant Tracker). */
  function bookingChip(b) {
    if (!b.code && !b.cal) return sessChip(b.session);
    return '<span class="vp-sess" title="Session: ' + esc(bookingTitle(b)) + '">' + esc(bookingCode(b) + (b.cal ? ' · ' + b.cal : '')) + '</span>';
  }
  /** The applicant's session, from their booked time: shown wherever the applicant is (owner, 2026-12-11). */
  function sessChip(code) {
    code = slotCode(code); if (!code) return '';
    return '<span class="vp-sess" title="Session: ' + esc(sessionLabel(code)) + '">' + esc(code) + '</span>';
  }
  /* RM0 is the main room (or the only room); RM1 and up are breakout rooms. */
  var ROOMS = ['RM0', 'RM1', 'RM2', 'RM3', 'RM4', 'RM5', 'RM6', 'RM7', 'RM8', 'RM9', 'RM10'];
  /* Where the bot posts a result: by the Session in My Session (bot/portal_queue.py RESULT_CHATS). */
  var RESULT_CIRCLE = { GM: 'PARC VE Gailey Morning', VC: 'PARC VE Early Morning', LN: 'PARC VE Late Night Team', WN: 'PARC VE Late Night Team' };
  function resultCircle(slot) { return RESULT_CIRCLE[slot] || 'PARC EXAM Communications'; }
  var ROOM_OPTS = ROOMS.map(function (r, i) { return [r, i ? r + ' · Breakout ' + i : 'RM0 · Main']; });
  /* VE functions, for a session and for an individual exam. */
  // In this order (owner, 2026-12-17): READ, RECD, AUTH, TIME, LINK, VELP, DRAW, ADMN, ASET, ZOOM.
  var FUNCS = [
    ['READ', 'Guide / Reader'], ['RECD', 'Record'], ['AUTH', 'Authorizer'], ['TIME', 'Time keeper'],
    ['LINK', 'Posts post-exam info link'], ['VELP', 'VE Examiner, will sign if needed'],
    ['DRAW', 'Draws boxes / pointer (Must be Approved by READ)'],
    ['ADMN', 'Admin / support'], ['ASET', 'Sets up applicant'], ['ZOOM', 'Zoom controller']
  ];
  // MULTI is not a function itself: it opens tick boxes, and the ticked ones are kept joined, e.g. "READ+VELP".
  var FUNC_OPTS = FUNCS.map(function (f) { return [f[0], f[0] + ' · ' + f[1]]; }).concat([['MULTI', 'MULTI · More than one']]);
  var FUNC_NAME = {};
  FUNCS.forEach(function (f) { FUNC_NAME[f[0]] = f[1]; });
  function funcList(v) {
    var seen = {};
    return String(v || '').split(/[+,\s]+/).filter(function (x) { if (!FUNC_NAME[x] || seen[x]) return false; seen[x] = 1; return true; });
  }
  function funcTitle(v) { return funcList(v).map(function (x) { return x + ' ' + FUNC_NAME[x]; }).join(', '); }
  /* Older rows may carry a separate "sign" flag from before VELP; show it as VELP. */
  function funcWithSign(v, sign) { var l = funcList(v); if (sign && l.indexOf('VELP') < 0) l.push('VELP'); return l.join('+'); }
  function funcTag(v, sign) {
    var l = funcList(funcWithSign(v, sign));
    return l.length ? '<span class="vp-code-tag" title="' + esc(funcTitle(l.join('+'))) + '">' + esc(l.join('+')) + '</span>' : '<span class="vp-code-tag">—</span>';
  }
  function isYouth(a) { a = parseInt(a, 10); return a > 0 && a <= 17; }
  /** Age in an age space: the age, whatever it is (owner, 2026-12-13); YOUTH marks 17 and under. */
  function ageShow(a) { a = parseInt(a, 10); return a > 0 ? String(a) : '—'; }
  function ageHtml(a) { return '<span class="mono">' + esc(ageShow(a)) + '</span>' + (isYouth(a) ? ' <span class="vp-youth">YOUTH</span>' : ''); }
  var OVERTIME_MIN = 60;          // in-progress rows are flagged after this
  var CENTRAL = 'America/Chicago';

  function rank(role) { return ROLES.indexOf(role); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function uid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  }
  function centralDate(d) {
    return new Intl.DateTimeFormat('en-CA', { timeZone: CENTRAL, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d || new Date());
  }
  function centralHour(d) {
    return +new Intl.DateTimeFormat('en-US', { timeZone: CENTRAL, hour: 'numeric', hourCycle: 'h23' }).format(d || new Date());
  }
  /** Weekday (0 Sun to 6 Sat) and minutes past midnight, in Central time. */
  function centralParts(d) {
    var p = {};
    new Intl.DateTimeFormat('en-US', { timeZone: CENTRAL, weekday: 'short', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' })
      .formatToParts(d).forEach(function (x) { p[x.type] = x.value; });
    return { dow: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday), mins: (+p.hour % 24) * 60 + +p.minute };
  }
  /**
   * The PARC session code for an exam starting at d (Central time), from the
   * owner's session schedule of 2026-12-11. Each window includes its start and
   * stops just before its end. Keep in step with sessionFor_() in the Apps Script
   * and session_rules.py in the bot.
   *   12:00-2:59 AM  VC  Vampire Crew, every day
   *    6:00-8:59 AM  SS  Saturday
   *    7:00-8:59 AM  GM  Morning, every day but Saturday
   *   12:00-1:59 PM  MB  Midday, every day (formerly MK and MJ)
   *    5:00-6:59 PM  TW  Tuesday and Wednesday  |  SS Sunday
   *    7:00-8:59 PM  LN  Late Night, every day
   *   11:00-11:59 PM WN  Very Late Night, every day
   *   any other time XP  Special (formerly XS, and SP before that)
   */
  function sessionFor(d) {
    var c = centralParts(d), m = c.mins;
    if (m < 180) return 'VC';
    if (c.dow === 6 && m >= 360 && m < 540) return 'SS';
    if (m >= 420 && m < 540) return 'GM';
    if (m >= 720 && m < 840) return 'MB';
    if (m >= 1020 && m < 1140) {
      if (c.dow === 2 || c.dow === 3) return 'TW';
      if (c.dow === 0) return 'SS';
      return 'XP';
    }
    if (m >= 1140 && m < 1260) return 'LN';
    if (m >= 1380) return 'WN';
    return 'XP';
  }
  function defaultSlot() { return sessionFor(new Date()); }
  /** A Date for a wall-clock time in Central on a YYYY-MM-DD day. */
  function centralWall(ymd, hh, mm) {
    var p = ymd.split('-').map(Number), guess = Date.UTC(p[0], p[1] - 1, p[2], hh, mm);
    for (var i = 0; i < 2; i++) {
      var c = centralParts(new Date(guess));
      var want = hh * 60 + mm, have = c.mins, diff = want - have;
      if (diff > 720) diff -= 1440; if (diff < -720) diff += 1440;
      guess += diff * 60000;
    }
    return new Date(guess);
  }
  /** "2026-12-02T20:30:00-06:00": the Central wall time with its offset, as Calendly links use. */
  function isoCentral(d) {
    var p = {};
    new Intl.DateTimeFormat('en-US', { timeZone: CENTRAL, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', timeZoneName: 'longOffset' })
      .formatToParts(d).forEach(function (x) { p[x.type] = x.value; });
    var off = (p.timeZoneName || 'GMT-06:00').replace('GMT', '') || '+00:00';
    return p.year + '-' + p.month + '-' + p.day + 'T' + p.hour + ':' + p.minute + ':' + p.second + off;
  }
  function centralClock(iso) {
    return new Date(iso).toLocaleTimeString('en-US', { timeZone: CENTRAL, hour: 'numeric', minute: '2-digit' });
  }
  function normName(s) { return String(s || '').toLowerCase().replace(/[^a-z]/g, ''); }
  function examBadges(exams) {
    return (exams || []).map(function (x) {
      return '<span class="vp-exam" title="' + esc((EXAMS[x] || {}).name || x) + '">' + esc(x) + '</span>';
    }).join(' ');
  }
  function fmtDur(sec) {
    sec = Math.max(0, Math.round(sec || 0));
    var h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s = sec % 60;
    var mm = String(m).padStart(2, '0'), ss = String(s).padStart(2, '0');
    return h ? h + ':' + mm + ':' + ss : mm + ':' + ss;
  }
  function utcStamp(d) { return (d || new Date()).toISOString().slice(0, 16).replace('T', ' ') + 'Z'; }
  function utcTime(iso) { return iso ? new Date(iso).toISOString().slice(11, 16) : '—'; }
  function localWhen(iso) {
    return iso ? new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—';
  }
  function daysUntil(dateStr) {
    if (!dateStr) return null;
    var t = new Date(dateStr + 'T12:00:00Z').getTime();
    return Math.round((t - Date.now()) / 86400000);
  }
  function fillSelect(sel, values, first) {
    sel.innerHTML = (first ? '<option value="">' + esc(first) + '</option>' : '') +
      values.map(function (v) {
        return Array.isArray(v) ? '<option value="' + esc(v[0]) + '">' + esc(v[1]) + '</option>' : '<option>' + esc(v) + '</option>';
      }).join('');
  }
  function download(name, text, type) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: type || 'text/plain' }));
    a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  function csv(rows) {
    return rows.map(function (r) {
      return r.map(function (v) {
        v = v == null ? '' : String(v);
        return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
      }).join(',');
    }).join('\r\n');
  }
  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
    return new Promise(function (ok, fail) {
      var t = document.createElement('textarea'); t.value = text; t.className = 've-allow-copy';
      t.style.position = 'fixed'; t.style.opacity = '0'; document.body.appendChild(t); t.select();
      try { document.execCommand('copy') ? ok() : fail(); } catch (e) { fail(e); }
      t.remove();
    });
  }
  function say(el, msg, kind) {
    if (!el) return;
    el.textContent = msg || '';
    el.classList.remove('is-error', 'is-ok');
    if (kind) el.classList.add('is-' + kind);
  }

  /* ------------------------------------------------------------------ store */
  var store = {
    get: function (area, k, d) { try { var v = area.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set: function (area, k, v) { try { area.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } },
    del: function (area, k) { try { area.removeItem(k); } catch (e) {} }
  };
  var LS = window.localStorage, SS = window.sessionStorage;
  var settings = store.get(LS, 'vp-settings', { telegram: '', zoom: '', size: 'normal', remember: true });
  /**
   * Save only these settings over what is stored now. Each tab holds its own copy, and
   * writing the whole copy let an older tab put back a zone chosen in another (W3VF, 2026-12-09).
   */
  function saveSettings(keys) {
    var cur = store.get(LS, 'vp-settings', null);
    if (!cur) { store.set(LS, 'vp-settings', settings); return; }   // nothing stored yet: all of them, defaults included
    keys.forEach(function (k) { cur[k] = settings[k]; });
    store.set(LS, 'vp-settings', cur);
  }
  function wsArea() { return settings.remember ? LS : SS; }

  /* ===================================================== Activity Log (shared) */
  // Every change is recorded with the VE who made it. The server does this for
  // the live portal; the demo keeps the same log in this browser.
  var READ_ONLY = { 'me': 1, 'profile.get': 1, 'history.list': 1, 'schedule.list': 1, 'results.list': 1, 'phonebook.list': 1, 'manifest.list': 1, 'pageout.list': 1,
    'session.roster': 1, 'exam.crew': 1, 'obs.list': 1, 'replacement.list': 1, 'retest.list': 1, 'activity.list': 1, 'exam.timer': 1, 'exam.elig': 1, 'exam.records': 1, 'dispositions.list': 1, 'pulse': 1 };
  function auditText(a, r) {
    var rec = r.rec || {}, v = r.ve || {}, p = r.pageout || {}, sq = function (x) { return String(x || '').replace(/^OTHER:/, ''); };
    switch (a) {
      case 'results.upsert':  return [rec.status === 'Reported' ? 'Saved exam result' : 'Exam in progress',
        [rec.applicant, rec.exam, rec.score != null ? rec.score + '/' + rec.out : '', rec.elapsed ? Math.round(rec.elapsed / 60) + ' min' : '',
         rec.sq ? 'SQ ' + sq(rec.sq) : '', rec.slot, rec.room].filter(Boolean).join(' · ')];
      case 'results.verify':  return [r.undo ? 'Undid verification' : 'Verified result', 'result ' + r.id];
      case 'rooms.ready':     return [r.ready ? 'Room READY' : 'Room READY off', [r.slot, r.room].filter(Boolean).join(' · ')];
      case 'rooms.help':      return [r.on ? 'Room HELP NEEDED' : 'Room HELP cleared', [r.slot, r.room].filter(Boolean).join(' · ')];
      case 'rooms.notready':  return [r.on ? 'Room NOT READY' : 'Room NOT READY cleared', [r.slot, r.room, r.why].filter(Boolean).join(' · ')];
      case 'setup.set':       return ['Applicant setup (SET)', (r.applicant || '') + (r._changed ? ' · ' + r._changed : '')];
      case 'applicant.evict': return ['EVICTED applicant', (r.applicant || '') + (r._stopped ? ' · stopped ' + r._stopped + ' unfinished exam(s)' : '')];
      case 'applicant.age':   return ['Applicant age', (r.applicant || '') + ' · ' + r.age];
      case 'applicant.ageclear': return ['Applicant age deleted', (r.applicant || '') + ' · was ' + (r.was || '?')];
      case 'exam.start':      return [r._action === 'override' ? 'Exam OVERRIDE' : r.mode === 'review' ? 'Loaded for review' : 'Started exam',
        [r.applicant, r.exam, r._why, r.explain ? 'reason: ' + r.explain : ''].filter(Boolean).join(' · ')];
      case 'exam.complete':   return ['Marked exam ' + (r.as || 'Done'), r.applicant || ''];
      case 'exam.forcestop':  return ['FORCE STOP TIMER', (r.applicant || '') + (r._secs != null ? ' · kept ' + fmtDur(r._secs) : '')];
      case 've.stop':         return [r.on ? 'Stopped a VE\'s portal' : 'Restarted a VE\'s portal', r.call];
      case 'sq.set':          return ['Set SQ', sq(r.sq)];
      case 'session.checkin': return ['Checked in', [r.date, r.slot, r.room, r.func].filter(Boolean).join(' · ')];
      case 'session.addve':   return ['Add VE', r.call + ' · ' + r.date + ' ' + r.slot];
      case 'exam.authorize':  return ['Authorize in ExamTools', [r.applicant, r.room, r.date + ' ' + r.slot].filter(Boolean).join(' · ')];
      case 'session.removeve': return ['Removed VE from session', r.call + ' · ' + r.date + ' ' + r.slot];
      case 'exam.assign':     return [r.loaded ? 'Joined exam crew' : 'Exam function', [r.call || 'self', r.applicant, r.func, r.room].filter(Boolean).join(' · ')];
      case 'results.reset':   return ['Reset exam (as if never run)', r._prior || r.applicant || ''];
      case 'exam.left':       return [r.dir === 'out' ? 'Marked VE left' : 'Marked VE returned', r.call];
      case 'obs.add':         return ['Added exam note', (r.applicant || '') + ': ' + String(r.text || '').slice(0, 200)];
      case 'alert.needves':   return ['Sent /needves', [r.date, r.slot].filter(Boolean).join(' ')];
      case 'calendar.suspend': return ['Pushed next available', r.choice === 'day' ? 'DAY' : r.choice + ' h'];
      case 'calendar.resume': return ['Cleared next available push', ''];
      case 'manifest.save':   return [r.originalCall ? 'Edited VE' : 'Added VE to manifest', [v.call, v.name, v.role, v.status, v.exception ? 'Exception' : '', r.pin ? 'PIN changed' : ''].filter(Boolean).join(' · ')];
      case 'manifest.sendpin': return ['Emailed new PIN', String(r.call || '').toUpperCase()];
      case 'profile.pin':     return ['Changed own PIN', ''];   // never the PINs
      case 'profile.save':    return ['Edited own profile', ['tz', 'tzLocal', 'telegram'].filter(function (k) { return r[k] != null; }).concat(r.notify ? ['notifications'] : []).join(', ')];
      case 'exam.ids':        return ['Opened FRN and PIN', (r.applicant || '') + ' · booking ' + r.bookingId];
      case 'pageout.send':    return ['Sent page-out', [p.date, p.time, 'need ' + p.need, (p.recipients || []).length + ' VEs', (p.channels || []).join('/')].join(' · ')];
      case 'replacement.create': return ['Created REPLACEMENT exam', r.forName];
      case 'replacement.cancel': return ['Canceled REPLACEMENT exam', r.id];
      case 'retest.send':     return [r.noEmail ? 'Copied Retest Fee message' : 'Sent Retest Fee', r.applicant + ' · ' + r.email];
      case 'retest.resend':   return ['Sent Retest Fee again', r.id];
      case 'retest.check':    return ['Checked Stripe payments', ''];
      case 'applicant.full':  return ['Viewed everything on file', r.name || r.bookingId];
      case 'log':             return [r.what || r.event, r.details || ''];
      case 'signin':          return ['Signed in', ''];
    }
    return [a, ''];
  }
  /** Something that happens only on this screen (stopwatch, copying, loading). */
  function logEvent(event, what, details) {
    if (!me) return;
    call('log', { event: event, what: what, details: details || '' }).catch(function () {});
  }

  /* ------------------------------------------------------------- data layer */
  var token = store.get(SS, 'vp-token', null) || store.get(LS, 'vp-token', null);
  // Overlord "View as": the lower role every request runs with ('' for their own). This tab only.
  var viewAs = store.get(SS, 'vp-viewas', '') || '';
  var me = null;

  /*
   * Every action a VE takes adds an hour to their session clock (owner, 2026-12-16): MOVE, READY,
   * NOT READY, HELP, SET, EVICT, SEND, Authorize, Start Stopwatch, Zip It!… Any change the portal
   * sends to the server counts, once it succeeds, when it comes from a click or a key press (not
   * from a background refresh). Check In still starts 2 hours, and Update and Load still add 2
   * (not an extra hour on top). The clock never runs more than 6 hours ahead, the most a sign-in
   * lasts on the server.
   */
  var lastGesture = 0;
  document.addEventListener('pointerdown', function () { lastGesture = Date.now(); }, true);
  document.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') lastGesture = Date.now(); }, true);
  var ACT_ADD = 3600000, NO_ACT_ADD = { 'log': 1, 'pulse': 1, 'me': 1, 'signin': 1, 'signout': 1, 'session.checkin': 1 };
  function actAdd(action) {
    if (!me || !checkedIn() || veStopped || sessLocked || !ws.lockAt) return;
    var now = Date.now();
    if (now - (ws.lastSessAdd || 0) < 3000) return;   // Update or Load just added its 2 hours
    var was = ws.lockAt;
    ws.lockAt = Math.min(Math.max(ws.lockAt, now) + ACT_ADD, now + sessCap());
    saveWs(); sessRender();
    if (ws.lockAt > was) logEvent('session-extend', 'Action (' + action + ') added up to 1 hour', 'Locks at ' + new Date(ws.lockAt).toISOString());
  }
  function call(action, data) {
    var byUser = me && Date.now() - lastGesture < 2500 && !NO_ACT_ADD[action] && (!READ_ONLY[action] || action === 'exam.timer');
    return call0(action, data).then(function (res) {
      if (byUser) { try { actAdd(action); } catch (e) {} }
      return res;
    });
  }
  function call0(action, data, tries) {
    if (DEMO) return Promise.resolve().then(function () {
      var out = demo(action, data || {});
      if (me && (!READ_ONLY[action] || action === 'exam.timer') && action !== 'me' && action !== 'signin') store.set(LS, 'vp-demo-pulse', Date.now() + '.' + Math.random());
      if (me && !READ_ONLY[action] && action !== 'me' && action !== 'signin') {
        var t = auditText(action, data || {}), db = demoDb();
        (db.audit = db.audit || []).push({ at: new Date().toISOString(), call: me.call, name: me.name, role: me.role,
          action: action === 'log' ? 'screen.' + (data.event || '') : action, what: t[0], details: t[1] });
        demoSave(db);
      }
      return out;
    }).catch(function (e) { if (e && !e.code) e.code = 'error'; throw e; });   // as the live doPost answers
    var body = Object.assign({ action: action, token: token }, viewAs ? { viewAs: viewAs } : {}, data || {});
    var sent = Date.now();
    return fetch(API, {
      method: 'POST',
      // text/plain keeps this a "simple" request, so Apps Script needs no CORS preflight.
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body),
      redirect: 'follow'
    }).then(function (r) { return r.json(); }).then(function (res) {
      if (res && res.serverNow) noteServerTime(res.serverNow, sent, Date.now());
      if (res && res.test) testBanner();
      if (!res || res.ok === false) {
        var err = new Error((res && res.error) || 'The server did not answer.');
        err.code = res && res.code;
        if (err.code === 'auth') signOut('Your sign-in has expired. Please sign in again.');
        // The portal was busy and nothing was changed (2026-12-20): ask again by itself, twice at most,
        // after 1.5 to 3 seconds. Never when part of the action was already saved: the new script says
        // 'busy-partial', but the live one (Dec 19) says 'busy' for both, so the words decide too.
        if (err.code === 'busy' && /Nothing was changed/i.test(err.message) && (tries || 0) < 2) {
          return new Promise(function (ok) { setTimeout(ok, 1500 + Math.random() * 1500); })
            .then(function () { return call0(action, data, (tries || 0) + 1); });
        }
        throw err;
      }
      return res;
    });
  }

  /*
   * PUSH (2026-12-19). With data-push set to the Cloudflare Worker's wss:// address, the screen keeps one
   * connection open and the Worker sends it each change, instead of the screen asking the Apps Script
   * every 2.5 seconds; schedule.list is answered by the Worker too, from one shared answer cut down for
   * this person by the script's own code. Every change (MOVE, SET, check-in, rooms...) still goes
   * straight to the script. If the connection drops or the Worker does not answer within 8 seconds, the
   * screen asks the script as before, and reconnects in the background. When the Worker says 'wait' (it
   * has no answer for that view yet and the script is building one), the screen waits up to 30 seconds:
   * asking the script itself would take as long and add to its load (2026-12-21, 30-screen test).
   */
  var PUSH = (main.getAttribute('data-push') || '').trim();
  var push = { ws: null, ready: false, key: '', wait: {}, tmr: {}, seq: 0, retry: 0, timer: null };
  function pushConnect() {
    if (!PUSH || DEMO || !token || typeof WebSocket === 'undefined') return;
    var key = token + '|' + (viewAs || '');
    if (push.ws && push.key === key) return;
    pushClose();
    push.key = key;
    var ws;
    try { ws = new WebSocket(PUSH); } catch (e) { pushLater(); return; }
    push.ws = ws;
    ws.onopen = function () { ws.send(JSON.stringify({ t: 'hello', token: token, viewAs: viewAs || undefined })); };
    ws.onmessage = function (ev) {
      var m; try { m = JSON.parse(ev.data); } catch (e) { return; }
      if (m.t === 'hi') {
        push.ready = true; push.retry = 0; if (m.test) testBanner();
        // What this screen shows may be older than the Worker's copy: take its version, and refresh
        // once from it (answered from the Worker's memory), so the next change it sends is not missed.
        if (m.v) pulseV = m.v;
        if (me && ((!$('panel-session').hidden) || tkMain() || saOn())) pulseRefresh();
      }
      else if (m.t === 'auth') { push.ready = false; push.key = 'refused'; }   // the script decides on its next answer; polling carries on
      else if (m.t === 'list') { var w = push.wait[m.id]; if (w) { delete push.wait[m.id]; clearTimeout(push.tmr[m.id]); delete push.tmr[m.id]; w(m.res); } }
      else if (m.t === 'wait' && push.wait[m.id]) { clearTimeout(push.tmr[m.id]); push.tmr[m.id] = setTimeout(pushGiveUp.bind(null, m.id), 30000); }
      else if (m.t === 'pulse') pulseGot(m, true);
    };
    ws.onclose = function () {
      if (push.ws !== ws) return;
      push.ws = null; push.ready = false; pushFailWaits();
      if (push.key !== 'refused') pushLater();
    };
    ws.onerror = function () { try { ws.close(); } catch (e) {} };
  }
  function pushLater() {
    clearTimeout(push.timer);
    // Spread at random, so the screens of a session do not all reconnect in the same instant.
    var ms = [1000, 2000, 5000, 10000, 15000][Math.min(push.retry++, 4)] * (0.75 + Math.random() * 0.5);
    push.timer = setTimeout(function () { push.key = ''; pushConnect(); }, ms);
  }
  function pushClose() {
    clearTimeout(push.timer);
    var ws = push.ws;
    push.ws = null; push.ready = false; push.key = ''; pushFailWaits();
    if (ws) { try { ws.close(); } catch (e) {} }
  }
  function pushFailWaits() { Object.keys(push.wait).forEach(pushGiveUp); }
  function pushGiveUp(id) { var w = push.wait[id]; clearTimeout(push.tmr[id]); delete push.tmr[id]; if (w) { delete push.wait[id]; w(null); } }
  /** schedule.list from the push Worker when connected, else (or if it does not answer) from the script. */
  function scheduleCall(data) {
    if (!push.ready || !push.ws) return call('schedule.list', data);
    var id = ++push.seq, sent = Date.now();
    return new Promise(function (ok) {
      push.wait[id] = ok;
      push.tmr[id] = setTimeout(pushGiveUp.bind(null, id), 8000);
      try { push.ws.send(JSON.stringify({ t: 'get', id: id, from: data.from, to: data.to, rd: data.roomsDate, slot: data.slot })); }
      catch (e) { pushGiveUp(id); }
    }).then(function (res) {
      if (!res || res.ok === false) return call('schedule.list', data);
      if (res.serverNow) noteServerTime(res.serverNow, sent, Date.now());
      if (res.test) testBanner();
      return res;
    });
  }

  /*
   * TEST COPY (2026-12-19). A copy of the portal Sheet says test: true in every answer, so nobody
   * mistakes it for the live portal (and a live Sheet that ever said it would show at once).
   */
  function testBanner() {
    if (document.getElementById('vp-test-banner')) return;
    var b = document.createElement('div');
    b.id = 'vp-test-banner';
    b.className = 'vp-test-banner';
    b.setAttribute('role', 'note');
    b.innerHTML = '<strong>TEST COPY.</strong> This portal runs on a copy of the Sheet. Nothing here is real, and no email, text or page-out leaves it.';
    var app = document.getElementById('vp-app'), at = app && app.parentNode ? app : document.body.firstChild;
    (at && at.parentNode ? at.parentNode : document.body).insertBefore(b, at && at.parentNode ? at : null);
  }

  /* ---------------------------------------------- demo backend (no server) */
  var DEMO_USERS = { 'VE': 'KD0XAD', 'Team Lead': 'KD0XAB', 'Admin': 'KD0XAK', 'Super Admin': 'KD0XAS', 'Overlord': 'KD0XAA' };

  function demoSeed() {
    var today = centralDate(), y = centralDate(new Date(Date.now() - 86400000));
    var soon = new Date(Date.now() + 40 * 86400000).toISOString().slice(0, 10);
    var later = new Date(Date.now() + 500 * 86400000).toISOString().slice(0, 10);
    var past = new Date(Date.now() - 20 * 86400000).toISOString().slice(0, 10);
    function ve(call, name, role, status, vecs, exp, tz, n) {
      return { call: call, name: name, role: role, status: status, vecs: vecs, expires: exp, tz: tz,
        phone: '(334) 555-01' + String(n).padStart(2, '0'), email: call.toLowerCase() + '@example.org',
        telegram: '@' + call.toLowerCase(), notes: '', hasPin: n !== 18, added: past, exception: '', onRoster: true, rosterVe: status !== 'Inactive' };
    }
    var manifest = [
      ve('KD0XAA', 'Sample Overlord', 'Overlord', 'Active', ['ARRL', 'W5YI'], later, 'Central', 10),
      ve('KD0XAK', 'Sample Admin', 'Admin', 'Active', ['ARRL'], later, 'Central', 20),
      ve('KD0XAS', 'Sample Super Admin', 'Super Admin', 'Active', ['ARRL'], later, 'Central', 14),
      ve('KD0XAB', 'Sample Lead One', 'Team Lead', 'Active', ['ARRL'], later, 'Central', 11),
      ve('KD0XAC', 'Sample Lead Two', 'Team Lead', 'Active', ['ARRL', 'GLAARG'], soon, 'Eastern', 12),
      ve('KD0XAD', 'Sample VE Dana', 'VE', 'Active', ['ARRL'], later, 'Central', 13),
      ve('KD0XAE', 'Sample VE Eli', 'VE', 'Active', ['ARRL'], later, 'Mountain', 14),
      ve('KD0XAF', 'Sample VE Fran', 'VE', 'Active', ['W5YI'], past, 'Pacific', 15),
      ve('KD0XAG', 'Sample VE Gus', 'VE', 'Active', ['ARRL'], later, 'Central', 16),
      ve('KD0XAH', 'Sample VE Hana', 'VE', 'Active', ['ARRL', 'Laurel'], soon, 'Eastern', 17),
      ve('KD0XAI', 'Sample VE Ian', 'VE', 'Active', [], '', 'Central', 18),
      ve('KD0XAJ', 'Sample VE Jo', 'VE', 'Inactive', ['ARRL'], past, 'Central', 19)
    ];
    manifest[5].notes = 'Renewal paperwork sent.';
    var now = Date.now();
    /* A day of bookings like the PARC sheet's, then results for the ones whose
       time has passed, so the board looks like the middle of a real day. */
    var bk = [
      [0, 30, 'Avery Sample', ['KT']], [7, 0, 'Blake Sample', ['KT']], [7, 20, 'Casey Sample', ['AG']],
      [7, 40, 'Drew Sample', ['KT', 'AG']], [10, 15, 'Emery Sample', ['AE']], [12, 0, 'Finley Sample', ['KT']],
      [12, 30, 'Gray Sample', ['AG']], [17, 0, 'Harper Sample', ['KT']], [17, 20, 'Indy Sample', ['AE']],
      [17, 45, 'Jules Sample', ['KT']], [18, 15, 'Kai Sample', ['AG']], [19, 0, 'Logan Sample', ['KT']],
      [19, 30, 'Morgan Sample', ['KT', 'AG', 'AE']], [20, 15, 'Noel Sample', ['AG']], [23, 0, 'Oakley Sample', ['KT']],
      [23, 30, 'Parker Sample', ['AE']], [1, 10, 'Ada Sample', ['AG']]
    ];
    var veRot = ['KD0XAD', 'KD0XAE', 'KD0XAG', 'KD0XAH', 'KD0XAB'], roomRot = ['RM1', 'RM2', 'RM3', 'RM4', 'RM0'];
    var bookings = [], results = [];
    bk.forEach(function (b, i) {
      var at = centralWall(today, b[0], b[1]);
      var bid = 'demo-' + today + '-' + i;
      // Some bookings already carry an SQ entered by the Admin or Team Lead.
      var preset = i % 3 === 0 ? ['ONL', 'HRP', 'REF', 'RPT', 'HS', 'ARRL'][i % 6] : '';
      // ZIPs include leading zeros (Boston, Newark) to show they come through as text.
      var places = [['Opelika', 'AL', '36801'], ['Boston', 'MA', '02134'], ['Columbus', 'GA', '31901'], ['Newark', 'NJ', '07102'], ['Dayton', 'OH', '45402'], ['Mesa', 'AZ', '85201'], ['Ames', 'IA', '50010']];
      var pl = places[i % places.length];
      bookings.push({ id: bid, date: today, start: at.toISOString(), name: b[2], exams: b[3], session: sessionFor(at),
        callsign: b[3][0] !== 'KT' ? 'KQ4' + String.fromCharCode(65 + i) + 'S' + String.fromCharCode(65 + (i * 3) % 26) : '',
        frn: '00' + String(31000000 + i * 104729).slice(0, 8), pin: String(1000 + (i * 7919) % 9000),   // a PIN is 4 digits
        // A few are missing paperwork (no phone, no street address) so the ASET pane shows it (2026-12-17).
        city: pl[0], state: pl[1], zip: pl[2], street: i % 7 === 6 ? '' : (100 + i * 7) + ' Sample St', phone: i % 5 === 2 ? '' : '(334) 555-02' + String(i).padStart(2, '0'), email: b[2].split(' ')[0].toLowerCase() + '.applicant@example.org',
        sq: preset, sqBy: preset ? (i % 2 ? 'KD0XAB (Team Lead)' : 'KD0XAA (Admin)') : '',
        age: { 10: 14, 13: 17 }[i] || null, resched: i === 4 || undefined });
      // The Calendly calendar each was booked on (owner, 2026-12-15); a Special's code follows it.
      var dcal = 'ABACEABDFASABEAAC'.charAt(i), dsess = sessionFor(at);
      bookings[bookings.length - 1].cal = dcal;
      bookings[bookings.length - 1].code = dsess === 'XP' ? ({ A: 'XA', B: 'XB', C: 'XC', D: 'XD', E: 'XS', F: 'XF', S: 'XT' })[dcal] : dsess;
      var t = at.getTime(), x = EXAMS[b[3][0]];
      if (t > now) return;
      var r = { id: uid(), bookingId: bid, scheduled: at.toISOString(), date: today, slot: sessionFor(at),
        room: roomRot[i % roomRot.length], applicant: b[2], exam: b[3][0], ve: veRot[i % veRot.length],
        started: new Date(t + 3 * 60000).toISOString(), out: x.out, elapsed: null, score: null,
        sq: bookings[i].sq || (i === 5 ? '' : i === 7 ? 'OTHER:Club meeting' : ['HS', 'ONL', 'REF'][i % 3]),
        status: 'In progress', reported: null, verifiedBy: '', verifiedAt: null };
      if (t + 75 * 60000 < now) {
        if (i % 5 === 3 && i !== 16) return;           // a no-show: booked, never started
        r.elapsed = (20 + (i * 7) % 30) * 60 + (i * 13) % 60;
        r.score = i === 5 ? null : (i % 4 === 1 || i === 16 ? x.pass - 4 : Math.min(x.out, x.pass + 2 + i % 6));
        if (r.score != null) r.passed = r.score >= x.pass;
        r.status = i % 2 === 0 && r.score != null ? 'Verified' : 'Reported';
        r.reported = new Date(new Date(r.started).getTime() + r.elapsed * 1000).toISOString();
        if (r.status === 'Verified') { r.verifiedBy = 'KD0XAB'; r.verifiedAt = r.reported; }
      } else if (t + 3 * 60000 > now) return;         // booked, VE not started yet
      results.push(r);
    });
    // Specials show their calendar's code (XA, XB, XS…) under the time (owner, 2026-12-15), as on the live
    // site, where the booking sheet has no Session column: the session itself stays XP, as it does there.
    // The rest of the week: a lighter schedule of bookings on each other day.
    var wk = new Date(today + 'T12:00:00Z').getUTCDay();
    var later = [[7, 10, ['KT']], [12, 15, ['AG']], [17, 30, ['KT']], [19, 15, ['AE']], [19, 45, ['KT', 'AG']], [0, 45, ['KT']]];
    var first = ['Sam', 'Tara', 'Uri', 'Vera', 'Wade', 'Xena', 'Yuri', 'Zoe', 'Abe', 'Bea', 'Cal', 'Dee'];
    for (var dd = -wk; dd <= 6 - wk; dd++) {
      if (dd === 0) continue;
      var day = new Date(new Date(today + 'T12:00:00Z').getTime() + dd * 86400000).toISOString().slice(0, 10);
      later.forEach(function (x, j) {
        if ((j + dd + 7) % 3 === 2) return;
        var at2 = centralWall(day, x[0], x[1]), n = (j * 5 + dd + 21) % first.length;
        bookings.push({ id: 'demo-' + day + '-' + j, date: day, start: at2.toISOString(), name: first[n] + ' Sample', exams: x[2],
          session: sessionFor(at2), callsign: '', frn: '00' + String(32000000 + n * 7717 + j), pin: String(3000 + (n * 911 + j) % 7000),
          city: 'Opelika', state: 'AL', phone: '(334) 555-03' + String(n).padStart(2, '0'), email: first[n].toLowerCase() + '.applicant@example.org',
          sq: j % 2 ? 'ONL' : '', sqBy: j % 2 ? 'KD0XAA (Admin)' : '', age: j === 4 ? 15 : null });
      });
    }
    [['Quinn Sample', 'AG', 'KD0XAB', 30], ['Riley Sample', 'KT', 'KD0XAD', 33]].forEach(function (a, i) {
      var at = centralWall(y, 19, i * 30);
      results.push({ id: uid(), date: y, slot: sessionFor(at), room: 'RM0', applicant: a[0], exam: a[1], ve: a[2],
        started: at.toISOString(), elapsed: 1900 + i * 300, score: a[3], out: EXAMS[a[1]].out, passed: true,
        status: 'Verified', reported: at.toISOString(), verifiedBy: 'KD0XAB', verifiedAt: at.toISOString() });
    });
    var pageouts = [{
      id: uid(), sent: new Date(now - 3 * 3600000).toISOString(), by: 'KD0XAA', date: today, time: '19:00',
      need: 2, urgency: 'Soon', note: '', channels: ['telegram', 'email'], recipients: ['KD0XAB', 'KD0XAC', 'KD0XAD', 'KD0XAE', 'KD0XAG', 'KD0XAH'],
      responses: { KD0XAE: 'yes', KD0XAG: 'yes', KD0XAH: 'no' }
    }];
    // VEs checked in to today's sessions, and who was on each exam.
    var sessionVes = [], crew = [], obs = [];
    var funcsRot = ['TIME', 'READ+VELP', 'RECD', 'AUTH', 'VELP'];
    var seen = {};
    results.forEach(function (r) { if (r.date === today) seen[r.slot] = 1; });
    seen[sessionFor(new Date())] = 1;
    Object.keys(seen).forEach(function (code, k) {
      veRot.forEach(function (c, j) {
        if ((j + k) % 5 === 4) return;
        sessionVes.push({ date: today, slot: code, call: c, func: funcsRot[j], room: j < 2 ? 'RM0' : 'RM' + (j - 1),
          checkin: new Date(now - (90 - j * 5) * 60000).toISOString(), addedBy: c });
      });
    });
    sessionVes.push({ date: today, slot: sessionFor(new Date()), call: 'KD0XAC', func: 'ADMN+ZOOM', room: 'RM0',
      checkin: new Date(now - 30 * 60000).toISOString(), addedBy: 'KD0XAB' });
    results.forEach(function (r, k) {
      if (!r.bookingId) return;
      crew.push({ key: r.bookingId, call: r.ve, func: 'TIME', room: r.room, events: [], loads: [r.started] });
      var other = veRot[(veRot.indexOf(r.ve) + 1) % veRot.length];
      crew.push({ key: r.bookingId, call: other, func: 'READ', room: r.room,
        events: k === 2 ? [{ out: new Date(new Date(r.started).getTime() + 9 * 60000).toISOString(), back: new Date(new Date(r.started).getTime() + 14 * 60000).toISOString() }] : [] });
    });
    if (results[1]) obs.push({ key: results[1].bookingId, call: results[1].ve, name: 'Sample VE', at: results[1].started,
      text: 'Applicant asked to adjust the camera; resolved before question 1.' });
    return { manifest: manifest, results: results, pageouts: pageouts, bookings: bookings, sessionVes: sessionVes, crew: crew, obs: obs,
      seededFor: today, v: 14 };
  }
  function demoDb() {
    var db = store.get(LS, 'vp-demo-db', null);
    if (!db || db.seededFor !== centralDate() || db.v !== 14) { db = demoSeed(); store.set(LS, 'vp-demo-db', db); }
    return db;
  }
  function demoSave(db) { store.set(LS, 'vp-demo-db', db); }
  function demoNeed(role) {
    if (rank(me.role) < rank(role)) { var e = new Error('Your role cannot do that.'); e.code = 'forbidden'; throw e; }
  }
  function sessions90(db, call) {
    var cut = centralDate(new Date(Date.now() - 90 * 86400000)), seen = {};
    db.results.forEach(function (r) { if (r.ve === call && r.date >= cut) seen[r.date + r.slot] = 1; });
    return Object.keys(seen).length;
  }
  /** Bookings with what VEs need to see: who has the applicant and how far along. No scores. */
  function withStatus(bookings, results, crew, obs) {
    // As the server: TIME and READ from the functions recorded on each exam.
    var jobs = {};
    (crew || []).forEach(function (x) {
      var ev = x.events || [];
      if (!x.bookingId || (ev.length && !ev[ev.length - 1].back)) return;
      funcList(x.func).forEach(function (f) {
        if (f === 'TIME' || f === 'READ') { var j = jobs[x.bookingId] = jobs[x.bookingId] || {}; (j[f] = j[f] || []).push(x.call); }
      });
    });
    var used = function (x) { return x.status !== 'In progress' || (x.run && (x.run.acc > 0 || x.run.since)) ? 1 : 0; };
    return bookings.map(function (b) {
      var r = results.filter(function (x) {
        if (x.status === 'Reset') return false;   // an Admin reset it: as if never run
        return x.bookingId ? x.bookingId === b.id : x.date === b.date && normName(x.applicant) === normName(b.name);
      }).sort(function (a, c) { return (used(c) - used(a)) || (a.started < c.started ? 1 : -1); })[0];
      if (b.resched) return Object.assign({}, b, { status: 'Rescheduled', frn: undefined, pin: undefined, phone: undefined, email: undefined, sq: '', age: null });
      var o = Object.assign({}, b, r ? { status: r.status === 'In progress' ? 'In progress' : 'Done', ve: r.ve,
        score: r.status !== 'In progress' && r.score != null ? r.score + '/' + r.out : '',
        times: results.filter(function (x) { return (x.bookingId ? x.bookingId === b.id : x.date === b.date && normName(x.applicant) === normName(b.name)) && x.status !== 'In progress' && x.status !== 'Reset' && x.elapsed != null; })
          .sort(function (a, c) { return a.started < c.started ? -1 : 1; }).slice(0, 3).map(function (x) { return { id: x.id, ve: x.ve, exam: x.exam, secs: x.elapsed, score: x.score, out: x.out }; }),
        run: r.status === 'In progress' ? (r.forcedBy ? { acc: r.elapsed || 0, since: null } : r.run || { acc: 0, since: new Date(r.started).getTime() }) : null,
        doneLabel: r.doneAs || '', recId: r.id, resultExam: r.exam,
        forced: r.forcedBy && r.status === 'In progress' ? { by: r.forcedBy, at: r.forcedAt, secs: r.elapsed || 0 } : null } : { status: 'Waiting' });
      var ddb = demoDb();
      o.examLog = (ddb.examLog || []).filter(function (x) { return x.bookingId === b.id; });
      o.evictedAt = o.examLog.filter(function (x) { return x.action === 'evict'; }).map(function (x) { return x.at; }).pop() || '';
      var dsp = (ddb.dispositions || []).filter(function (x) { return x.bookingId === b.id; }).pop();
      if (dsp && dsp.disposition !== 'Reopened' && !(r && r.started > dsp.at)) {
        o.status = 'Closed'; o.disposition = { what: dsp.disposition, explain: dsp.explain, by: dsp.by, at: dsp.at };
      }
      (o.times || []).forEach(function (t) { t.corr = (ddb.corrections || []).filter(function (c) { return c.recId === t.id; }); t.corrected = t.corr.length; });
      if (!o.sq && r && r.sq) { o.sq = r.sq; o.sqBy = r.ve; }
      o.jobs = jobs[b.id] || null;
      o.notes = (obs || []).filter(function (x) { return x.key === b.id; }).length;
      // Demo realism (owner, 2026-12-17): an applicant whose time passed 20+ minutes ago and who never
      // started cannot still be Waiting. They show as No Show, Rescheduled, Cancelled or Equipment.
      var gone = !r && o.status === 'Waiting' && new Date(b.start).getTime() < Date.now() - 20 * 60000;
      var la = o.setup && o.setup.length ? o.setup[o.setup.length - 1].data || {} : {};
      if (gone && (!la.astatus || la.astatus === 'Scheduled')) {
        var n = 0; String(b.id).split('').forEach(function (ch) { n += ch.charCodeAt(0); });
        var why = ['No Show', 'Rescheduled', 'Cancelled', 'Equipment'][n % 4];
        o.setup = (o.setup || []).concat([{ at: new Date(new Date(b.start).getTime() + 20 * 60000).toISOString(), by: 'KD0XAB', byName: 'Sample Lead One',
          data: Object.assign({}, la, { astatus: why, aroom: '', aphase: why === 'No Show' ? 'Departed' : '' }) }]);
      }
      return o;
    }).sort(function (a, c) { return a.start < c.start ? -1 : 1; });
  }
  function publicContact(v) {
    return { call: v.call, name: v.name, role: v.role, status: v.status, vecs: v.vecs, tz: v.tz,
      phone: v.phone, email: v.email, telegram: v.telegram, mobile: v.phone, home: '', hoip: '' };
  }
  /* Demo Room Status Bar: same rules as roomsFor_, roomSetups_ and roomWhere_ in Code.gs. */
  // A room's on and task are its standing setup (owner, 2026-12-22): the newest rooms.set for that room in
  // any session on any day, until someone changes it. READY, NOT READY, HELP and effects stay per session.
  function demoSetups(db) {
    var best = {};
    Object.keys(db.rooms || {}).forEach(function (k) {
      var x = db.rooms[k], id = k.split('|')[2], t = x && x.at ? Date.parse(x.at) || 0 : -1;
      if (t >= 0 && (!best[id] || t >= best[id].t)) best[id] = { t: t, x: x };
    });
    return best;
  }
  function demoRooms(db, date, slot) {
    var saved = db.rooms || {}, setups = demoSetups(db);
    return ['WR', 'R0', 'R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7', 'R8', 'R9', 'R10'].map(function (id) {
      var x = saved[date + '|' + slot + '|' + id], st = setups[id] && setups[id].x, task = st ? st.task || '' : '';
      var on = st ? !!st.on && (id === 'WR' || !!task) : id === 'WR';
      var ready = !!(x && x.ready);   // no task needed (2026-12-15)
      if (ready) ready = !db.bookings.some(function (b) { var w = demoWhere(db, b); return w && w.room === id && new Date(w.at) >= new Date(x.readyAt); });
      var nr = !!(x && x.notReady);
      if (nr) ready = false;
      return { room: id, on: on, task: task, ready: ready, readyBy: ready ? x.readyBy : '',
        help: !!(x && x.help), helpBy: x && x.help ? x.helpBy : '', helpWhy: x && x.help ? x.helpWhy || '' : '',
        fx: x && x.fxId && Date.now() - new Date(x.fxAt).getTime() < 120000 ? { id: x.fxId, kind: x.fxKind, by: x.fxBy, at: x.fxAt } : null,
        notReady: nr, notReadyWhy: nr ? x.notReadyWhy : '', notReadyBy: nr ? x.notReadyBy : '', notReadyAt: nr ? x.notReadyAt : null };
    });
  }
  function demoClearReady(db, date, slot, room) {
    var x = (db.rooms || {})[date + '|' + slot + '|' + room];
    if (x && x.ready) { x.ready = false; x.readyBy = ''; x.readyAt = ''; }
  }
  function demoWhere(db, b) {
    var best = null;
    var put = function (room, at, by) { if (!best || new Date(at) >= new Date(best.at)) best = { room: room, at: at, by: by }; };
    (db.roomlog || []).forEach(function (x) { if (x.bookingId === b.id) put(x.room, x.at, x.by); });
    var l = b.setup || [];
    if (l.length) {
      var rm = function (dd) { return dd.aphase === 'Departed' ? '' : (dd.aroom || ''); }, room = rm(l[l.length - 1].data), since = l[l.length - 1];
      for (var i = l.length - 2; i >= 0; i--) { if (rm(l[i].data) === room) since = l[i]; else break; }
      put(room, since.at, since.by);
    }
    return best;
  }
  function demo(action, d) {
    var db = demoDb();
    if (action === 'me' || action === 'signin') {
      var role = store.get(LS, 'vp-demo-role', 'VE'); role = ROLE_ALIAS[role] || role;   // the page before 2026-12-15 says Admin Plus
      var u = db.manifest.filter(function (v) { return v.call === DEMO_USERS[role]; })[0];
      // In the demo the Overlord stands in for Gary and Collin, who alone may deactivate.
      return { ok: true, token: 'demo', user: { call: u.call, name: u.name, role: u.role, canDeactivate: u.role === 'Overlord', tz: u.tz || '', tzLocal: !!u.tzLocal } };
    }
    if (action === 'results.drop') {
      var di = db.results.findIndex(function (r) { return r.id === d.id; });
      if (di >= 0) {
        var dr = db.results[di];
        if (dr.ve !== me.call || dr.status !== 'In progress' || dr.score != null) throw new Error('Only your own unstarted record can be removed.');
        db.results.splice(di, 1); demoSave(db);
      }
      return { ok: true };
    }
    if (action === 'results.upsert') {
      if (d.rec && d.rec.status === 'Reported') {
        var off = demoOfficial(db, d.rec);
        if (!off.ok) {
          var xo = EXAMS[d.rec.exam];
          db.obs.push({ key: d.rec.bookingId || d.rec.id, applicant: d.rec.applicant, call: me.call, name: me.name, at: new Date().toISOString(),
            text: 'Unofficial time (not the official exam record: ' + off.why + '). Date ' + d.rec.date + ' · submitted ' + centralClock(new Date().toISOString()) + ' CT · room ' +
              (d.rec.room || '—') + ' · ' + d.rec.applicant + ' · By ' + me.call + ' · exam ' + d.rec.exam + ' · duration ' + (d.rec.elapsed == null ? '—' : fmtDur(d.rec.elapsed)) +
              ' · score ' + (d.rec.score == null || d.rec.score === '' ? '—' : d.rec.score + '/' + xo.out) });
          demoSave(db); return { ok: true, noted: off.why };
        }
      }
      var rec = Object.assign({}, d.rec, { ve: me.call, timeBy: d.rec.timeTyped ? me.call : '' }), post = rec.post;
      delete rec.timeTyped; delete rec.post;
      var i = db.results.findIndex(function (r) { return r.id === rec.id; });
      if (i < 0) {   // a new exam record needs its START (Code.gs upsertResult_)
        var st9 = (db.examLog || []).filter(function (y) { return y.recId === rec.id && /^(start|override)/.test(y.action); }).pop();
        if (!st9) { var ne = new Error('Start the exam first: Load the applicant and choose Start ' + rec.exam + ' (Review Purposes Only does not start an exam).'); ne.code = 'notstarted'; throw ne; }
        if (st9.exam !== rec.exam) { var ne2 = new Error('This exam was started as ' + st9.exam + ', not ' + rec.exam + '. Choose Start ' + rec.exam + ' to change it.'); ne2.code = 'notstarted'; throw ne2; }
      }
      if (i >= 0) {
        var ex9 = db.results[i];
        if (ex9.forcedBy && !d.rec.timeTyped) { rec.run = { acc: ex9.elapsed || 0, since: null }; rec.elapsed = ex9.elapsed; }   // seconds
        if (ex9.doneAs && rec.status === 'In progress') rec.status = ex9.status;
        if (db.results[i].ve !== me.call && rank(me.role) < 1) throw new Error('That result belongs to another VE.');
        if (db.results[i].status === 'Reset') { var re = new Error('An Admin reset this exam. Load the applicant again to start over.'); re.code = 'reset'; throw re; }
        if (db.results[i].status === 'Verified') rec.status = 'Verified';
        db.results[i] = Object.assign(db.results[i], rec);
      } else db.results.push(rec);
      var dr = db.results[i >= 0 ? i : db.results.length - 1], sent = '';
      if (post && dr.status === 'Reported') { sent = (dr.postedDemo ? 'Demo: a correction would go to the ' : 'Demo: would send to the ') + dr.slot + ' Telegram chat'; dr.postedDemo = true; }
      demoSave(db); return sent ? { ok: true, posted: sent } : { ok: true };
    }
    if (action === 'schedule.list') {
      var lead = rank(me.role) >= 1, from = d.from || d.date, to = d.to || d.date;
      var list = withStatus(db.bookings.filter(function (b) { return b.date >= from && b.date <= to; }), db.results, db.crew, db.obs);
      (db.repl || []).forEach(function (x) {
        if (x.status === 'Canceled' || x.date < from || x.date > to) return;
        if (db.bookings.some(function (b) { return b.replId === x.id; })) return;
        list.push(replPlaceholder(x));
      });
      list.sort(function (a, c) { return a.start < c.start ? -1 : 1; });
      var svs = {};
      db.sessionVes.forEach(function (x) {
        if (x.date < from || x.date > to || x.absent) return;
        var mv = db.manifest.filter(function (v) { return v.call === x.call; })[0];
        (svs[x.date + '|' + x.slot] = svs[x.date + '|' + x.slot] || []).push({ call: x.call, name: mv ? mv.name : '', room: x.room || '', func: x.func || '', checkin: x.checkin || '' });
      });
      return { ok: true, sessionVes: svs, stopped: (db.stops || {})[me.call] || null, stops: rank(me.role) >= 2 ? db.stops || {} : undefined, rooms: d.slot ? demoRooms(db, d.roomsDate || from, d.slot) : undefined, bookings: list.map(function (b) {
        var pl = (db.pulls || []).filter(function (x) { return x.bookingId === b.id && x.date === b.date; }).pop();
        b.bookedSession = b.session; b.pulled = null;
        if (pl && pl.to && pl.to !== b.session) { b.pulled = { from: b.session, by: pl.by, name: pl.byName, at: pl.at }; b.session = pl.to; }
        b.where = demoWhere(db, b);
        if (!lead) {   // Team Lead and up (a VE: exam.ids on Load, or the PIN of an applicant in their own room)
          var mySv = db.sessionVes.filter(function (x) { return x.date === b.date && vSlot(x.slot) === vSlot(b.session) && x.call === me.call && !x.absent; })[0];
          var inMine = mySv && /^RM\d{1,2}$/.test(mySv.room || '') && b.where && b.where.room === 'R' + mySv.room.slice(2);
          delete b.phone; delete b.email; delete b.frn; delete b.zip; delete b.street; if (!inMine) delete b.pin;
        }
        if (b.setup) {
          // A VE sees the newest SET only, without address, phone or email.
          b.setup = lead ? b.setup.slice() : b.setup.slice(-1).map(function (x) {
            var c = Object.assign({}, x, { data: Object.assign({}, x.data) });
            ['street', 'zip', 'phone', 'email'].forEach(function (k) { delete c.data[k]; });
            return c;
          });
        }
        return b;
      }) };
    }
    var veName = function (c) { var v = db.manifest.filter(function (x) { return x.call === c; })[0]; return v ? v.name : ''; };
    if (action === 'session.checkin') {
      var sv = db.sessionVes.filter(function (x) { return x.date === d.date && x.slot === d.slot && x.call === me.call; })[0];
      if (!sv) { sv = { date: d.date, slot: d.slot, call: me.call, addedBy: me.call, checkin: new Date().toISOString() }; db.sessionVes.push(sv); }
      sv.func = funcList(d.func).join('+'); sv.room = d.room; demoSave(db); return { ok: true };
    }
    var DEMO_ET_PROTECTED = ['KD0XAJ'];
    if (action === 'session.roster') {
      demoNeed('Team Lead');
      return { ok: true, ves: db.sessionVes.filter(function (x) { return x.date === d.date && x.slot === d.slot; }).map(function (x) {
        var keys = {};
        db.bookings.forEach(function (b) { if (b.date === d.date && b.session === d.slot) keys[b.id] = 1; });
        return Object.assign({ name: veName(x.call), exams: db.crew.filter(function (c) { return c.call === x.call && keys[c.key]; }).length }, x);
      }), examtools: d.slot === 'XP' ? null : {
        // Demo: two VEs on the ExamTools session who never checked in, plus everyone who did.
        calls: db.sessionVes.filter(function (x) { return x.date === d.date && x.slot === d.slot; }).map(function (x) { return x.call; }).slice(1).concat(['KD0XAE', 'KD0XAJ']),
        updated: new Date().toISOString(), session: 'demo' }, etProtected: DEMO_ET_PROTECTED,
        etPending: (db.etRemoved || []).filter(function (x) { return x.date === d.date && x.slot === d.slot; }).map(function (x) { return x.call; }) };
    }
    if (action === 'session.etremove') {
      // Demo of the server's rules: only VEs marked absent, never a protected team lead.
      demoNeed('Team Lead');
      db.etRemoved = db.etRemoved || [];
      var q = [], sk = [];
      [].concat(d.calls || []).forEach(function (c) {
        var v = db.sessionVes.filter(function (x) { return x.date === d.date && x.slot === d.slot && x.call === c; })[0];
        if (DEMO_ET_PROTECTED.indexOf(c) >= 0) sk.push(c + ' is a team lead and stays on ExamTools');
        else if (!v || !v.absent) sk.push(c + ' is not marked absent');
        else { db.etRemoved.push({ date: d.date, slot: d.slot, call: c }); q.push(c); }
      });
      demoSave(db); return { ok: true, queued: q, skipped: sk };
    }
    if (action === 'session.addve') {
      demoNeed('Team Lead');
      var had = db.sessionVes.filter(function (x) { return x.date === d.date && x.slot === d.slot && x.call === d.call; })[0];
      if (had) had.absent = '';   // already in: Add VE still goes to the bot
      else db.sessionVes.push({ date: d.date, slot: d.slot, call: d.call, func: '', room: '', checkin: new Date().toISOString(), addedBy: me.call });
      demoSave(db); return { ok: true, unknown: !veName(d.call), already: !!had };
    }
    if (action === 'session.attend') {
      demoNeed('Team Lead');
      var call0 = String(d.call || '').toUpperCase();
      var sv = db.sessionVes.filter(function (x) { return x.date === d.date && x.slot === d.slot && x.call === call0; })[0];
      if (!sv && d.state === 'present' && !db.manifest.some(function (m) { return m.call === call0 && m.status !== 'Inactive'; }))
        throw new Error(call0 + ' is not an active VE on the Manifest. Use Add VE for someone new.');
      if (!sv) { sv = { date: d.date, slot: d.slot, call: call0, func: '', room: '', checkin: '', addedBy: me.call }; db.sessionVes.push(sv); }
      sv.absent = d.state === 'absent' ? me.call + ' ' + new Date().toISOString() : '';
      if (d.state === 'present' && !sv.checkin) sv.checkin = new Date().toISOString();
      demoSave(db); return { ok: true };
    }
    if (action === 'session.removeve') {
      demoNeed('Admin');
      db.sessionVes = db.sessionVes.filter(function (x) { return !(x.date === d.date && x.slot === d.slot && x.call === d.call); });
      demoSave(db); return { ok: true };
    }
    if (action === 'rooms.set') {
      demoNeed('Admin');
      var rlist = demoRooms(db, d.date, d.slot), rr = rlist.filter(function (x) { return x.room === d.room; })[0];
      if (!rr) throw new Error('Unknown room.');
      var task = d.task === undefined ? rr.task : (d.task || '');
      if (task === 'Available' && task !== rr.task && !can('rooms.set')) throw new Error('Only a Super Admin or Overlord marks a room Available.');
      if (!can('rooms.set') && d.room !== 'R0') {   // Admin: status of an open room only (2026-12-15)
        if (!rr.on) throw new Error('Only a Super Admin or Overlord opens ' + d.room + '.');
        if (d.on === false || (d.room !== 'WR' && !task)) throw new Error('Only a Super Admin or Overlord closes ' + d.room + '.');
      }

      db.rooms = db.rooms || {};
      var on0 = d.on === undefined ? (task ? true : rr.on) : !!d.on;
      if (d.room !== 'WR' && !task) on0 = false;   // no task = off
      var old0 = db.rooms[d.date + '|' + d.slot + '|' + d.room] || {}, keep0 = !!old0.ready && (d.on === undefined || on0) &&
        !((rr.task === 'Testing' || rr.task === 'Tech Support') && task !== 'Testing' && task !== 'Tech Support');
      db.rooms[d.date + '|' + d.slot + '|' + d.room] = { on: on0, task: task, by: me.call, at: new Date().toISOString(),
        ready: keep0, readyBy: keep0 ? old0.readyBy : '', readyAt: keep0 ? old0.readyAt : '',
        notReady: on0 && !!old0.notReady, notReadyWhy: old0.notReadyWhy, notReadyBy: old0.notReadyBy, notReadyAt: old0.notReadyAt,
        help: !!old0.help, helpBy: old0.helpBy, helpAt: old0.helpAt, helpWhy: old0.helpWhy,
        fxId: old0.fxId, fxKind: old0.fxKind, fxBy: old0.fxBy, fxAt: old0.fxAt };
      demoSave(db); return { ok: true, rooms: demoRooms(db, d.date, d.slot) };
    }
    if (action === 'rooms.ready') {
      if (!roomBoss() && !(d.ready && can('lead'))) {   // a toggle for the VE checked in to that room (2026-12-15); Team Lead and up mark any room READY (2026-12-21)
        var sv0 = db.sessionVes.filter(function (x) { return x.date === d.date && vSlot(x.slot) === vSlot(d.slot) && x.call === me.call && !x.absent; }).pop();
        var mine0 = sv0 && /^RM\d{1,2}$/.test(sv0.room || '') ? 'R' + sv0.room.slice(2) : '';
        if (mine0 !== d.room) throw new Error('Check in to ' + d.room.replace('R', 'RM') + ' first: READY is for the room you are assigned to.');
      }
      // READY clears the room (owner, 2026-12-21), as Code.gs roomsReady_ does.
      var clr = d.ready && Array.isArray(d.clear) ? d.clear.slice(0, 20) : [];
      var outIds = clr.map(function (c) { return c.id; }).filter(function (id) {
        var bk = db.bookings.filter(function (b) { return b.id === id; })[0], w = bk && demoWhere(db, bk); return !!(w && w.room === d.room); });
      var going1 = db.results.filter(function (x) { return outIds.indexOf(x.bookingId) >= 0 && x.status === 'In progress' && !x.forcedBy && (!x.run || x.run.since); });
      if (going1.length) throw new Error(going1.map(function (x) { return x.applicant; }).join(', ') + (going1.length > 1 ? ' have' : ' has') + ' an exam timer running in ' + d.room + '. Stop it and send the result first.');
      outIds.forEach(function (id) { (db.roomlog = db.roomlog || []).push({ at: new Date().toISOString(), bookingId: id, room: '', by: me.call }); });
      var cur1 = demoRooms(db, d.date, d.slot).filter(function (x) { return x.room === d.room; })[0];
      db.rooms = db.rooms || {};
      var k1 = d.date + '|' + d.slot + '|' + d.room, x1 = db.rooms[k1] || { on: cur1.on, task: cur1.task };
      x1.ready = !!d.ready; x1.readyBy = d.ready ? me.call : ''; x1.readyAt = d.ready ? new Date().toISOString() : '';
      if (d.ready) { x1.notReady = false; x1.notReadyWhy = ''; x1.notReadyBy = ''; x1.notReadyAt = ''; }   // READY ends NOT READY
      db.rooms[k1] = x1; demoSave(db); return { ok: true, rooms: demoRooms(db, d.date, d.slot) };
    }
    if (action === 'pulse') {   // the demo's stand-in for the server's cache-only change check
      var fxl = [];
      Object.keys(db.rooms || {}).forEach(function (k) {
        var x = db.rooms[k], p = k.split('|');
        if (x.fxId && p[0] === d.date && p[1] === vSlot(d.slot) && Date.now() - new Date(x.fxAt).getTime() < 120000)
          fxl.push({ id: x.fxId, room: p[2], kind: x.fxKind, by: x.fxBy, at: x.fxAt });
      });
      return { ok: true, v: store.get(LS, 'vp-demo-pulse', '0'), fx: fxl };
    }
    if (action === 'fx.send') {
      var sv7 = db.sessionVes.filter(function (x) { return x.call === me.call && x.date === d.date && vSlot(x.slot) === vSlot(d.slot) && !x.absent; }).pop();
      var rm7 = sv7 && /^RM\d{1,2}$/.test(sv7.room || '') ? 'R' + sv7.room.slice(2) : '';
      demoNeed('Admin');
      var kind7 = d.kind === 'popcorn' ? 'popcorn' : d.kind === 'zip' ? 'zip' : '';
      if (!kind7) throw new Error('Unknown effect.');
      if (!rm7) throw new Error('Check in to your room first.');
      db.rooms = db.rooms || {};
      var k7 = d.date + '|' + vSlot(d.slot) + '|' + rm7, x7 = db.rooms[k7] || { on: false, task: '' }, id7 = uid();
      x7.fxId = id7; x7.fxKind = kind7; x7.fxBy = me.call; x7.fxAt = new Date().toISOString();
      db.rooms[k7] = x7; demoSave(db); return { ok: true, id: id7, room: rm7 };
    }
    if (action === 'rooms.help') {
      demoNeed('Team Lead');
      var cur3 = demoRooms(db, d.date, d.slot).filter(function (x) { return x.room === d.room; })[0];
      db.rooms = db.rooms || {};
      var k3 = d.date + '|' + d.slot + '|' + d.room, x3 = db.rooms[k3] || { on: cur3.on, task: cur3.task };
      if (d.on && !String(d.why || '').trim()) throw new Error('Enter what help is needed.');
      x3.help = !!d.on; x3.helpBy = d.on ? me.call : ''; x3.helpAt = d.on ? new Date().toISOString() : ''; x3.helpWhy = d.on ? String(d.why).trim().slice(0, 200) : '';
      db.rooms[k3] = x3; demoSave(db); return { ok: true, rooms: demoRooms(db, d.date, d.slot) };
    }
    if (action === 'rooms.notready') {
      var why2 = String(d.why || '').trim().slice(0, 120);
      if (d.on && !why2) throw new Error('Enter why the room is NOT READY.');
      if (!roomBoss()) {
        var sv2 = db.sessionVes.filter(function (x) { return x.date === d.date && x.slot === d.slot && x.call === me.call; })[0];
        var mine2 = sv2 && /^RM\d{1,2}$/.test(sv2.room || '') ? 'R' + sv2.room.slice(2) : '';
        if (mine2 !== d.room) throw new Error('Check in to ' + d.room.replace('R', 'RM') + ' first: NOT READY is for the room you are assigned to.');
      }
      var cur2 = demoRooms(db, d.date, d.slot).filter(function (x) { return x.room === d.room; })[0];
      db.rooms = db.rooms || {};
      var k2 = d.date + '|' + d.slot + '|' + d.room, x2 = db.rooms[k2] || { on: cur2.on, task: cur2.task };
      if (d.on) { x2.ready = false; x2.readyBy = ''; x2.notReady = true; x2.notReadyWhy = why2; x2.notReadyBy = me.call; x2.notReadyAt = new Date().toISOString(); }
      else { x2.notReady = false; x2.notReadyWhy = ''; x2.notReadyBy = ''; x2.notReadyAt = ''; }
      db.rooms[k2] = x2; demoSave(db); return { ok: true, rooms: demoRooms(db, d.date, d.slot) };
    }
    if (action === 'applicant.pull') {   // Pull In (2026-12-21), as Code.gs pull_ does
      if (!can('lead') && !demoCanMove(db, d.date, d.slot)) throw new Error('Only Team Lead and up, or a VE whose task is ZOOM, ADMN or ASET, pulls an applicant into a session.');
      if (d.date !== centralDate()) throw new Error('Pull In is for today\'s applicants only.');
      (db.pulls = db.pulls || []).push({ at: new Date().toISOString(), date: d.date, bookingId: d.bookingId, applicant: d.applicant || '', from: d.from || '', to: d.to, by: me.call, byName: me.name });
      demoSave(db); return { ok: true };
    }
    if (action === 'rooms.move') {
      if (!demoCanMove(db, d.date, d.slot)) throw new Error('Only Admin and up, or a VE whose task is ZOOM, ADMN or ASET, moves applicants.');
      if (!d.bookingId) throw new Error('Load an applicant first.');
      (db.roomlog = db.roomlog || []).push({ at: new Date().toISOString(), bookingId: d.bookingId, room: d.room || '', by: me.call });
      demoClearReady(db, d.date, d.slot, d.room);   // nothing else is saved for the room, as in Code.gs roomsMove_
      demoSave(db); return { ok: true };
    }
    if (action === 'exam.assign') {
      // 2026-12-15: loading or timing no longer moves the applicant; only MOVE does.
      var who = d.call && d.call !== me.call ? (demoNeed('Team Lead'), d.call) : me.call;
      var cr = db.crew.filter(function (x) { return x.key === d.key && x.call === who; })[0];
      if (!cr) { cr = { key: d.key, bookingId: d.bookingId || '', applicant: d.applicant || '', date: d.date, call: who, events: [], loads: [] }; db.crew.push(cr); }
      cr.loads = cr.loads || [];
      if (d.loaded && who === me.call) cr.loads.push(new Date().toISOString());
      cr.func = funcList(d.func).join('+'); cr.room = d.room; cr.updated = new Date().toISOString(); demoSave(db); return { ok: true };
    }
    if (action === 'exam.crew') {
      demoNeed('Team Lead');
      return { ok: true, crew: db.crew.filter(function (x) { return x.key === d.key; }).map(function (x) { return Object.assign({ name: veName(x.call) }, x); }) };
    }
    if (action === 'exam.left') {
      demoNeed('Team Lead');
      db.crew.forEach(function (x) {
        if (x.key !== d.key || x.call !== d.call) return;
        if (d.dir === 'out') x.events.push({ out: new Date().toISOString(), back: null });
        else if (x.events.length) x.events[x.events.length - 1].back = new Date().toISOString();
      });
      demoSave(db); return { ok: true };
    }
    if (action === 'obs.add') {
      db.obs.push({ key: d.key, applicant: d.applicant, call: me.call, name: me.name, at: new Date().toISOString(), text: String(d.text).slice(0, 1000) });
      demoSave(db); return { ok: true };
    }
    if (action === 'obs.list') {
      return { ok: true, notes: db.obs.filter(function (x) { return x.key === d.key; }) };
    }
    if (action === 'alert.needves') {
      demoNeed('Admin');
      return { ok: true };
    }
    if (action === 'log') return { ok: true };
    if (action === 'overlord.history') {
      demoNeed('Overlord');
      var inR = function (at) { var dd = centralDate(new Date(at)); return (!d.from || dd >= d.from) && (!d.to || dd <= d.to); };
      return { ok: true, entries: db.obs.filter(function (o) { return inR(o.at); }).map(function (o) {
        return { at: o.at, source: 'note', call: o.call, name: o.name, what: o.applicant, details: o.text };
      }).concat((db.audit || []).filter(function (x) { return inR(x.at) && x.action !== 'obs.add'; }).map(function (x) {
        return { at: x.at, source: 'activity', call: x.call, name: x.name, role: x.role, what: x.what || x.action, details: x.details };
      })).concat([{ at: new Date(Date.now() - 3600e3).toISOString(), source: 'profile', call: 'KD0XAB', name: 'Demo Admin', what: 'KD0XAC: tz', details: 'Eastern → Central' },
        { at: new Date(Date.now() - 7200e3).toISOString(), source: 'sheet', call: 'PARC bot', name: '', what: 'Demo Applicant · ' + centralDate(), details: 'NOTES: (blank) → VE note KD0XAB: Demo note · portal exam note' }])
        .sort(function (a, c) { return a.at < c.at ? 1 : -1; }) };
    }
    if (action === 'activity.list') {
      demoNeed('Admin');
      return { ok: true, log: (db.audit || []).filter(function (x) {
        var dd = centralDate(new Date(x.at)); return (!d.from || dd >= d.from) && (!d.to || dd <= d.to);
      }).slice().reverse() };
    }
    if (action === 'replacement.create') {
      demoNeed('Admin');
      var nm = String(d.forName || '').trim();
      if (!nm) throw new Error("Enter the applicant's name.");
      var taken = (db.repl || []).filter(function (x) { return x.status !== 'Canceled'; }).map(function (x) { return new Date(x.start).getTime(); });
      var at = replSlot(new Date(), taken), iso = isoCentral(at);
      var rr = { id: uid(), created: new Date().toISOString(), by: me.call, start: at.toISOString(), session: sessionFor(at), date: centralDate(at),
        link: replLink('https://calendly.com/parctesting/replacement-exam', iso, nm), forName: nm, status: 'Waiting' };
      (db.repl = db.repl || []).push(rr); demoSave(db);
      // Demo only: the applicant signs up through the link a few seconds later.
      setTimeout(function () {
        var db2 = demoDb(), x = (db2.repl || []).filter(function (y) { return y.id === rr.id; })[0];
        if (!x || x.status === 'Canceled') return;
        db2.bookings.push({ id: 'demo-repl-' + rr.id, replId: rr.id, replacement: true, date: rr.date, start: rr.start, session: rr.session,
          name: rr.forName, exams: ['KT'], callsign: '', frn: '', pin: '', city: 'Opelika', state: 'AL',
          phone: '(334) 555-0399', email: 'corrected.email@example.org', sq: '', sqBy: '', age: null });
        demoSave(db2);
        if (!$('panel-board').hidden) loadBoard();
        if (!$('panel-session').hidden) loadSchedule();
      }, 6000);
      return { ok: true, replacement: rr };
    }
    if (action === 'replacement.list') {
      demoNeed('Team Lead');
      return { ok: true, replacements: (db.repl || []).filter(function (x) { return x.date === d.date; }).map(function (x) {
        var bk = db.bookings.filter(function (b) { return b.replId === x.id; })[0];
        return Object.assign({}, x, x.status !== 'Canceled' && bk ? { status: 'Booked', bookedName: bk.name } : {});
      }).reverse() };
    }
    if (action === 'replacement.cancel') {
      demoNeed('Admin');
      (db.repl || []).forEach(function (x) { if (x.id === d.id) x.status = 'Canceled'; });
      demoSave(db); return { ok: true };
    }
    if (action === 'retest.send' || action === 'retest.resend' || action === 'retest.list' || action === 'retest.check') {
      demoNeed('Team Lead');
      db.fees = db.fees || [];
      if (action === 'retest.send') {
        var fid = 'retest-' + uid().replace(/[^a-z0-9]/gi, '').slice(0, 12);
        var fee = { id: fid, created: new Date().toISOString(), by: me.call, applicant: d.applicant, email: d.email, bookingId: d.bookingId || '',
          resultId: d.resultId || '', exam: d.exam || '', date: d.date || centralDate(), status: 'Sent' };
        fee.link = feeLink(fee);
        db.fees.push(fee); demoSave(db);
        // Demo only: the applicant pays a few seconds later.
        setTimeout(function () {
          var db2 = demoDb(), f2 = (db2.fees || []).filter(function (x) { return x.id === fid; })[0]; if (!f2) return;
          Object.assign(f2, { status: 'Paid', amount: 15, currency: 'usd', method: 'Apple Pay', last4: '5038',
            paidAt: new Date().toISOString(), paymentIntent: 'pi_demo' + fid.slice(-8) });
          demoSave(db2);
          if (!$('panel-board').hidden) loadFees();
        }, 8000);
        return { ok: true, fee: fee };
      }
      if (action === 'retest.resend') return { ok: true };
      var date = d.date;
      return { ok: true, checked: action === 'retest.check' ? new Date().toISOString() : null,
        fees: db.fees.filter(function (f) { return f.date === date || f.status !== 'Paid'; }).slice().reverse() };
    }
    if (action === 'applicant.full') {
      demoNeed('Admin');
      var bk = db.bookings.filter(function (b) { return b.id === d.bookingId; })[0] ||
        db.bookings.filter(function (b) { return normName(b.name) === normName(d.name); })[0];
      var nm = bk ? bk.name : d.name;
      var record = bk ? [
        ['Name', bk.name], ['Start Time', new Date(bk.start).toLocaleString('en-US', { timeZone: CENTRAL })], ['License', bk.exams.join(' + ')],
        ['Callsign', bk.callsign], ['FRN', bk.frn], ['PIN', bk.pin], ['Email', bk.email], ['Phone', bk.phone],
        ['Street Address', '100 Sample St'], ['City', bk.city], ['State', bk.state], ['ZIP', '36801'],
        ['Date of Birth', bk.age ? (new Date().getFullYear() - bk.age) + '-04-15' : '1980-04-15'],
        ['How did you hear about us?', bk.sq ? sqText(bk.sq) : ''], ['Accommodations requested', ''],
        ['Event Type', 'Exam Sessions ' + 'ABCDEF'[bk.id.length % 6]], ['Booked At', new Date(new Date(bk.start).getTime() - 5 * 86400000).toLocaleString('en-US', { timeZone: CENTRAL })],
        ['Booking ID', bk.id]
      ] : [];
      var keys = {};
      var exams = db.results.filter(function (r) { return (bk && r.bookingId === bk.id) || normName(r.applicant) === normName(nm); });
      exams.forEach(function (r) { keys[r.bookingId || r.id] = 1; });
      if (bk) keys[bk.id] = 1;
      return { ok: true, record: record, exams: exams,
        crew: db.crew.filter(function (c) { return keys[c.key]; }).map(function (c) { return Object.assign({ name: veName(c.call) }, c); }),
        notes: db.obs.filter(function (o) { return keys[o.key] || normName(o.applicant) === normName(nm); }) };
    }
    if (action === 'setup.set') {
      demoNeed('Team Lead');
      if (!d.bookingId) throw new Error('Choose an applicant with Setup first.');
      var sb = db.bookings.filter(function (b) { return b.id === d.bookingId; })[0];
      if (!sb) throw new Error('That applicant is not on the schedule.');
      var sdata = {};
      Object.keys(d.data || {}).forEach(function (k) { var v = d.data[k]; if (v !== '' && v != null && v !== false) sdata[k] = String(v === true ? '1' : v); });
      if (sdata.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(sdata.email)) throw new Error('That email address does not look right.');
      var last9 = sb.setup && sb.setup.length ? sb.setup[sb.setup.length - 1] : null;
      var before = last9 ? last9.data : {};
      var mode9 = d.mode === 'lock' || d.mode === 'unlock' ? d.mode : 'set', lk9 = last9 && last9.lock;
      if (mode9 !== 'set') demoNeed('Team Lead');
      if (lk9 && !lockYields(lk9)) { var le = new Error(lockedText(lk9)); le.code = 'locked'; throw le; }
      if (mode9 === 'unlock' && !lk9) throw new Error('This applicant is not locked.');
      if (mode9 === 'unlock') sdata = Object.assign({}, before);
      ['aroom', 'aphase'].forEach(function (k) { if (before[k]) sdata[k] = before[k]; else delete sdata[k]; });   // SET never moves
      var held9 = mode9 === 'lock' ? { by: me.call, name: me.name, role: me.role, at: new Date().toISOString() } : mode9 === 'unlock' ? null : lk9 || null;
      d._changed = (mode9 === 'lock' ? 'LOCK SET. ' : mode9 === 'unlock' ? 'UNLOCK SET. ' : lk9 && lk9.by !== me.call ? 'Override of ' + lk9.by + '\'s lock. ' : '') +
        (Object.keys(Object.assign({}, before, sdata)).filter(function (k) { return String(before[k] || '') !== String(sdata[k] || ''); }).join(', ') || 'no changes');
      sb.setup = (sb.setup || []).concat([{ data: sdata, by: me.call, byName: me.name, at: new Date().toISOString(), lock: held9, how: mode9 }]);
      if (sdata.sq) { sb.sq = sdata.sq; sb.sqBy = me.call + ' (' + me.role + ')'; }
      if (sdata.age) { sb.age = +sdata.age; delete sb.ageCleared; }   // the age set here is the age everywhere
      demoSave(db); return { ok: true };
    }
    if (action === 'exam.elig') {
      var bk9 = db.bookings.filter(function (b) { return b.id === d.bookingId; })[0];
      return { ok: true, exams: eligCalc(demoHistory(db, d), bk9 ? bk9.exams : [], d.date, d.slot, me.role) };
    }
    if (action === 'exam.start') {
      db.examLog = db.examLog || [];
      var lg = function (act, extra) {
        db.examLog.push(Object.assign({ at: new Date().toISOString(), date: d.date, slot: d.slot, bookingId: d.bookingId || '', applicant: d.applicant,
          exam: d.exam || '', action: act, reason: d.mode === 'review' ? 'Review Purposes Only' : 'Start ' + d.exam, explain: d.explain || '',
          verbal: !!d.verbal, recId: d.recId || '', by: me.call, role: me.role, prev: '' }, extra || {}));
      };
      if (!d.applicant) throw new Error('Load an applicant first.');
      if (d.mode === 'review') { lg('load-review'); demoSave(db); return { ok: true, review: true }; }
      var bk8 = db.bookings.filter(function (b) { return b.id === d.bookingId; })[0];
      var e8 = eligCalc(demoHistory(db, d), bk8 ? bk8.exams : [], d.date, d.slot, me.role)[d.exam];
      if (!e8) throw new Error('Choose Start KT, AG or AE.');
      if (e8.verbal && d.verbal !== true) { var ve8 = new Error('Ask the applicant whether they have studied and are prepared to pass ' + d.exam + ', and tick that they said yes.'); ve8.code = 'verbal'; throw ve8; }
      var pv = e8.prev ? JSON.stringify({ exam: e8.prev.exam, score: e8.prev.score + '/' + e8.prev.out, time: fmtDur(e8.prev.secs), date: e8.prev.date, slot: e8.prev.slot }) : '';
      if (!e8.ok) {
        if (rank(me.role) < rank(e8.need)) { var oe = new Error(d.exam + ' needs an ' + e8.need + ' override: ' + e8.why + '.'); oe.code = 'eligibility'; throw oe; }
        if (String(d.explain || '').trim().length < 10) throw new Error('Write why this exception is allowed (at least a sentence).');
        d._action = 'override'; d._why = e8.why;
        lg('override', { prev: pv, reason: 'Start ' + d.exam + ' (' + e8.need + ' override)' }); demoSave(db); return { ok: true, override: true, why: e8.why };
      }
      d._why = e8.why;
      lg(e8.courtesy ? 'start-courtesy' : 'start', { prev: pv }); demoSave(db); return { ok: true, courtesy: !!e8.courtesy, why: e8.why };
    }
    if (action === 'exam.complete') {
      demoNeed('Team Lead');
      var as9 = d.as === 'Complete' ? 'Complete' : 'Done', bc = db.bookings.filter(function (b) { return b.id === d.bookingId; })[0];
      var lkc = bc && bc.setup && bc.setup.length ? bc.setup[bc.setup.length - 1].lock : null;
      if (lkc && !lockYields(lkc)) { var lce = new Error(lockedText(lkc)); lce.code = 'locked'; throw lce; }
      var mine9 = db.results.filter(function (x) { return x.bookingId === d.bookingId && x.status !== 'Reset'; }).sort(function (a, c) { return a.started < c.started ? -1 : 1; });
      var run9 = mine9.filter(function (x) { return x.status === 'In progress'; }), secs9 = null;
      (run9.length ? run9 : mine9.slice(-1)).forEach(function (x) {
        if (x.status === 'In progress') {
          var tot = x.run ? (x.run.acc || 0) + (x.run.since ? (Date.now() - x.run.since) / 1000 : 0) : (Date.now() - new Date(x.started).getTime()) / 1000;
          if (x.elapsed == null || (x.run && x.run.since)) x.elapsed = Math.round(tot);
          x.run = null; x.status = 'Reported'; secs9 = x.elapsed;
        }
        x.doneAs = as9; x.doneBy = me.call;
      });
      if (bc) {
        var dd = Object.assign({}, bc.setup && bc.setup.length ? bc.setup[bc.setup.length - 1].data : {}); dd.astatus = as9; if (dd.aphase === 'Testing') delete dd.aphase;
        bc.setup = (bc.setup || []).concat([{ data: dd, by: me.call, byName: me.name, at: new Date().toISOString(), lock: lkc, how: 'status ' + as9 }]);
      }
      db.examLog = (db.examLog || []).concat([{ at: new Date().toISOString(), date: d.date, slot: d.slot, bookingId: d.bookingId, applicant: d.applicant, exam: '', action: 'complete', reason: as9, by: me.call, role: me.role, prev: secs9 != null ? 'timer stopped at ' + fmtDur(secs9) : '' }]);
      demoSave(db); return { ok: true, as: as9, secs: secs9 };
    }
    if (action === 'applicant.evict') {
      demoNeed('Admin');
      var stop9 = 0;
      db.results.forEach(function (x) {
        if (x.bookingId !== d.bookingId || x.status !== 'In progress') return;
        var tt = x.run ? (x.run.acc || 0) + (x.run.since ? (Date.now() - x.run.since) / 1000 : 0) : (Date.now() - new Date(x.started).getTime()) / 1000;
        x.elapsed = Math.round(tt); x.run = null; x.resetFrom = 'In progress (evicted)'; x.status = 'Reset'; x.resetBy = me.call; stop9++;
      });
      var be = db.bookings.filter(function (x) { return x.id === d.bookingId; })[0];
      if (be && be.setup && be.setup.length) {
        var le9 = be.setup[be.setup.length - 1], de = Object.assign({}, le9.data);
        delete de.aroom; delete de.aphase; if (de.astatus === 'Testing') de.astatus = 'Scheduled';
        be.setup = be.setup.concat([{ data: de, by: me.call, byName: me.name, at: new Date().toISOString(), lock: le9.lock, how: 'evict' }]);
      }
      (db.roomlog = db.roomlog || []).push({ at: new Date().toISOString(), bookingId: d.bookingId, room: '', by: me.call });
      db.examLog = (db.examLog || []).concat([{ at: new Date().toISOString(), date: d.date, slot: d.slot, bookingId: d.bookingId, applicant: d.applicant, exam: '', action: 'evict', reason: 'Evicted', by: me.call, role: me.role, prev: stop9 ? stop9 + ' unfinished exam(s) closed as Reset' : '' }]);
      d._stopped = stop9;
      demoSave(db); return { ok: true, stopped: stop9 };
    }
    if (action === 'applicant.move') {
      if (!demoCanMove(db, d.date, d.slot)) throw new Error('Only Admin and up, or a VE whose task is ZOOM, ADMN or ASET, moves applicants between rooms.');
      var bm = db.bookings.filter(function (b) { return b.id === d.bookingId; })[0]; if (!bm) throw new Error('Choose an applicant.');
      var lm = bm.setup && bm.setup.length ? bm.setup[bm.setup.length - 1] : null, dm = Object.assign({}, lm ? lm.data : {});
      if (d.room) dm.aroom = d.room; else delete dm.aroom;
      if (d.aphase) dm.aphase = d.aphase; else if (d.room === 'WR') dm.aphase = 'Waiting'; else delete dm.aphase;
      if (dm.aphase === 'Testing') { if (!dm.astatus || dm.astatus === 'Scheduled') dm.astatus = 'Testing'; } else if (dm.astatus === 'Testing') dm.astatus = 'Scheduled';
      bm.setup = (bm.setup || []).concat([{ data: dm, by: me.call, byName: me.name, at: new Date().toISOString(), lock: lm ? lm.lock : null, how: 'move' }]);
      (db.roomlog = db.roomlog || []).push({ at: new Date().toISOString(), bookingId: d.bookingId, room: d.aphase === 'Departed' ? '' : (d.room || ''), by: me.call });
      if (d.room && d.aphase !== 'Departed') demoClearReady(db, d.date, d.slot, d.room);
      demoSave(db); return { ok: true, rooms: demoRooms(db, d.date, d.slot) };
    }
    if (action === 'exam.records') {
      db.corrections = db.corrections || [];
      return { ok: true, records: db.results.filter(function (x) { return x.bookingId === d.bookingId && x.status !== 'Reset' && x.status !== 'In progress'; })
        .sort(function (a, c) { return a.started < c.started ? -1 : 1; }).map(function (x, i) {
          return { id: x.id, n: i + 1, exam: x.exam, secs: x.elapsed, score: x.score, out: x.out, ve: x.ve, status: x.status,
            mayCorrect: x.ve === me.call || can('exam.correct'), corrections: db.corrections.filter(function (c) { return c.recId === x.id; }) };
        }) };
    }
    if (action === 'exam.correct') {
      var xr = db.results.filter(function (y) { return y.id === d.id; })[0];
      if (!xr || xr.status === 'Reset') throw new Error('That exam record is not on file.');
      if (xr.status === 'In progress') throw new Error('That exam is still in progress: finish it first.');
      if (xr.ve !== me.call && !can('exam.correct')) throw new Error('Only the VE who submitted it, or a Team Lead and up, corrects an exam.');
      if (String(d.reason || '').trim().length < 5) throw new Error('Write the reason for the correction.');
      var exr = EXAMS[xr.exam], ns = d.elapsed == null || d.elapsed === '' ? xr.elapsed : Math.round(+d.elapsed), nsc = d.score == null || d.score === '' ? xr.score : Math.round(+d.score);
      if (nsc != null && (nsc < 0 || nsc > exr.out)) throw new Error('Score out of range (0 to ' + exr.out + ').');
      db.corrections = (db.corrections || []).concat([{ recId: xr.id, at: new Date().toISOString(), by: me.call, role: me.role, reason: d.reason,
        oldElapsed: xr.elapsed, oldScore: xr.score, oldVe: xr.ve, newElapsed: ns, newScore: nsc }]);
      d._was = fmtDur(xr.elapsed || 0) + ' ' + xr.score + '/' + xr.out; d._now = fmtDur(ns || 0) + ' ' + nsc + '/' + xr.out; d.applicant = xr.applicant;
      xr.elapsed = ns; xr.score = nsc; if (xr.run) xr.run = { acc: ns, since: null };
      demoSave(db); return { ok: true, posted: xr.postedDemo ? 'Demo: a correction would go to the ' + xr.slot + ' Telegram chat' : '' };
    }
    if (action === 'applicant.dispose') {
      demoNeed('Team Lead');
      if (!d.disposition) throw new Error('Choose a disposition.');
      if (d.disposition === 'Other' && String(d.explain || '').trim().length < 5) throw new Error('Write what happened (required for Other).');
      db.dispositions = (db.dispositions || []).concat([{ bookingId: d.bookingId, date: d.date, slot: d.slot, applicant: d.applicant, disposition: d.disposition,
        explain: d.explain || '', by: me.call, byName: me.name, role: me.role, at: new Date().toISOString() }]);
      var bd = db.bookings.filter(function (b) { return b.id === d.bookingId; })[0];
      if (bd) {
        var ld9 = bd.setup && bd.setup.length ? bd.setup[bd.setup.length - 1] : null, dd9 = Object.assign({}, ld9 ? ld9.data : {});
        if (d.disposition === 'Reopened') { if (dd9.astatus === 'Finished') delete dd9.astatus; } else { dd9.astatus = 'Finished'; dd9.aphase = 'Departed'; }
        bd.setup = (bd.setup || []).concat([{ data: dd9, by: me.call, byName: me.name, at: new Date().toISOString(), lock: ld9 ? ld9.lock : null, how: 'disposition ' + d.disposition }]);
      }
      if (d.disposition !== 'Reopened') (db.roomlog = db.roomlog || []).push({ at: new Date().toISOString(), bookingId: d.bookingId, room: '', by: me.call });
      db.examLog = (db.examLog || []).concat([{ at: new Date().toISOString(), date: d.date, slot: d.slot, bookingId: d.bookingId, applicant: d.applicant, exam: '', action: 'disposition', reason: d.disposition, explain: d.explain || '', by: me.call, role: me.role, prev: '' }]);
      demoSave(db); return { ok: true };
    }
    if (action === 'dispositions.list') {
      demoNeed('Team Lead');
      var f9 = d.from || d.date, t9b = d.to || d.date;
      return { ok: true, list: (db.dispositions || []).filter(function (x) { return x.date >= f9 && x.date <= t9b; }) };
    }
    if (action === 'exam.forcestop') {
      demoNeed('Team Lead');
      var h9 = db.results.filter(function (x) { return x.status === 'In progress' && ((d.id && x.id === d.id) || (!d.id && x.bookingId === d.bookingId)); })
        .sort(function (a, c) { return a.started < c.started ? 1 : -1; })[0];
      if (!h9) throw new Error('There is no exam timer running for ' + (d.applicant || 'this applicant') + '.');
      var t9 = h9.run ? (h9.run.acc || 0) + (h9.run.since ? (Date.now() - h9.run.since) / 1000 : 0) : (Date.now() - new Date(h9.started).getTime()) / 1000;
      h9.elapsed = Math.round(t9); h9.run = { acc: h9.elapsed, since: null }; h9.forcedBy = me.call; h9.forcedAt = new Date().toISOString();
      d._secs = h9.elapsed;
      db.examLog = (db.examLog || []).concat([{ at: new Date().toISOString(), date: h9.date, slot: h9.slot, bookingId: h9.bookingId, applicant: h9.applicant, exam: h9.exam, action: 'force-stop', reason: '', by: me.call, role: me.role, prev: 'kept ' + fmtDur(h9.elapsed) + ' (VE ' + h9.ve + ')' }]);
      demoSave(db); return { ok: true, secs: h9.elapsed, id: h9.id };
    }
    if (action === 'applicant.age') {
      var a9 = parseInt(d.age, 10);
      if (!(a9 >= 1 && a9 <= 120)) throw new Error('Enter the age in years.');
      db.bookings.forEach(function (b) { if (b.id === d.bookingId) { b.age = a9; delete b.ageCleared; } });
      db.results.forEach(function (r) { if (r.bookingId === d.bookingId) r.age = a9; });
      demoSave(db); return { ok: true, age: a9 };
    }
    if (action === 'applicant.ageclear') {
      demoNeed('Super Admin');
      db.bookings.forEach(function (b) { if (b.id === d.bookingId) { b.age = null; b.ageCleared = true; } });
      db.results.forEach(function (r) { if (r.bookingId === d.bookingId) r.age = ''; });
      demoSave(db); return { ok: true, age: null };
    }
    if (action === 've.stop') {
      demoNeed('Admin');
      db.stops = db.stops || {};
      if (d.on) db.stops[d.call] = { by: me.call, byName: me.name, at: new Date().toISOString() }; else delete db.stops[d.call];
      demoSave(db); return { ok: true, stops: db.stops };
    }
    if (action === 'sq.set') {
      demoNeed('Team Lead');
      if (!sqValid(d.sq)) throw new Error('Choose an SQ.');
      var by = me.call + ' (' + me.role + ')';
      db.bookings.forEach(function (b) { if (d.bookingId && b.id === d.bookingId) { b.sq = d.sq; b.sqBy = by; } });
      db.results.forEach(function (r) { if ((d.resultId && r.id === d.resultId) || (d.bookingId && r.bookingId === d.bookingId)) r.sq = d.sq; });
      demoSave(db); return { ok: true };
    }
    if (action === 'exam.timer') {
      db.results.forEach(function (r) {
        if (r.id === d.id && r.status === 'In progress' && !r.forcedBy && (r.ve === me.call || rank(me.role) >= 1)) r.run = { acc: +d.acc || 0, since: d.since || null };
      });
      demoSave(db); return { ok: true };
    }
    if (action === 'results.reset') {
      demoNeed('Admin');
      var prior = [];
      db.results.forEach(function (r) {
        if (r.status === 'Reset' || !((d.id && r.id === d.id) || (d.bookingId && r.bookingId === d.bookingId))) return;
        prior.push([r.applicant, r.exam, r.status, 'VE ' + r.ve, r.score != null ? r.score + '/' + r.out : '',
          r.elapsed != null ? Math.round(r.elapsed / 60) + ' min' : '', r.verifiedBy ? 'verified by ' + r.verifiedBy : ''].filter(Boolean).join(' · '));
        r.resetFrom = r.status; r.status = 'Reset'; r.resetBy = me.call; r.resetAt = new Date().toISOString(); r.run = null;
      });
      if (!prior.length) throw new Error('Nothing to reset: this applicant has no exam on file.');
      d._prior = prior.join(' | ') + (d.reason ? ' · reason: ' + d.reason : '');
      demoSave(db); return { ok: true, reset: prior.length };
    }
    if (action === 'results.list') {
      demoNeed('Team Lead');
      return { ok: true, results: db.results.filter(function (r) { return r.date === d.date; }) };
    }
    if (action === 'results.verify') {
      demoNeed('Team Lead');
      db.results.forEach(function (r) {
        if (r.id === d.id) {
          if (d.undo) { r.status = 'Reported'; r.verifiedBy = ''; r.verifiedAt = null; }
          else { r.status = 'Verified'; r.verifiedBy = me.call; r.verifiedAt = new Date().toISOString(); }
        }
      });
      var vr = db.results.filter(function (r) { return r.id === d.id; })[0], pub = [];
      if (vr && !d.undo && !vr.published) { vr.published = true; pub = ['Demo: would post to the ' + vr.slot + ' chat and fill the APL and PARC day sheets']; }
      demoSave(db); return { ok: true, published: pub };
    }
    if (action === 'phonebook.list') {
      demoNeed('Team Lead');
      return { ok: true, contacts: db.manifest.map(publicContact) };
    }
    if (action === 'manifest.list') {
      demoNeed('Admin');
      return { ok: true, manifest: db.manifest.map(function (v) { return Object.assign({}, v, { sessions90: sessions90(db, v.call) }); }) };
    }
    if (action === 'exam.ids') {
      var eb = db.bookings.filter(function (b) { return b.id === d.bookingId; })[0];
      if (!eb) throw new Error('That booking was not found.');
      if (rank(me.role) < 1 && eb.date !== centralDate()) throw new Error('FRN and PIN open only for an applicant booked today.');
      return { ok: true, frn: eb.frn, pin: eb.pin };
    }
    if (action === 'profile.pin') {   // the demo keeps no PINs: it checks the rules and changes nothing
      var pbad = pinProblem(d.pin);
      if (!d.current) throw new Error('Enter your current PIN.');
      if (pbad) throw new Error(pbad);
      if (d.confirm != null && d.confirm !== d.pin) throw new Error('The new PIN and its confirmation do not match.');
      return { ok: true, token: 'demo', notified: ['email to a***@e***.com', 'Telegram'] };
    }
    if (action === 'profile.get' || action === 'profile.save') {
      var mine = db.manifest.filter(function (x) { return x.call === me.call; })[0];
      if (action === 'profile.save') {
        if (d.tz != null) mine.tz = d.tz;
        if (d.tzLocal != null) mine.tzLocal = d.tzLocal === true;
        if (d.telegram != null) mine.telegram = d.telegram && d.telegram[0] !== '@' ? '@' + d.telegram : d.telegram;
        if (d.notify) mine.notify = d.notify;
        demoSave(db);
      }
      return { ok: true, profile: { call: mine.call, name: mine.name, role: mine.role, status: mine.status, tz: mine.tz, tzLocal: !!mine.tzLocal, telegram: mine.telegram,
        email: mine.email, mobile: mine.phone, home: '', hoip: '', onRoster: true, telegramLinked: true,
        notify: mine.notify || NOTIFY_DEFAULT, priorities: ['Routine', 'Soon', 'Urgent'] } };
    }
    if (action === 'history.list') {
      demoNeed('Admin');
      return { ok: true, history: (db.history || []).filter(function (x) { return x.call === d.call; }).reverse() };
    }
    if (action === 'manifest.sendpin') {
      demoNeed('Admin');
      var sp = db.manifest.filter(function (x) { return x.call === d.call; })[0];
      if (!sp) throw new Error(d.call + ' is not on the manifest.');
      if (sp.status === 'Inactive') throw new Error(d.call + ' is Inactive. Reactivate them first.');
      sp.hasPin = true; demoSave(db);
      return { ok: true, sentTo: sp.email.charAt(0) + '***@e***.org' };
    }
    if (action === 'manifest.save') {
      demoNeed('Admin');
      var v = d.ve, j = db.manifest.findIndex(function (x) { return x.call === (d.originalCall || v.call); });
      if (!d.originalCall && j >= 0) throw new Error(v.call + ' is already on the manifest.');
      var keep = j >= 0 ? db.manifest[j] : { added: centralDate(), hasPin: false };
      var self = j >= 0 && keep.call === me.call, isOL = can('roles.manage');
      if (me.role !== 'Overlord' && ((v.role === 'Overlord' && keep.role !== 'Overlord') || (j >= 0 && keep.role === 'Overlord' && !self)))
        throw new Error('Only an Overlord can make or change an Overlord.');
      var deact = j >= 0 && v.status === 'Inactive' && keep.status !== 'Inactive';
      if (self && deact) throw new Error('You cannot deactivate your own account.');
      if (!isOL) {
        if (self && (v.role !== keep.role || v.status !== keep.status)) throw new Error('You cannot change your own role or status.');
        if (j >= 0 && !self && rank(keep.role) >= rank(me.role)) throw new Error('Only a higher role can edit a ' + keep.role + '.');
        if (!self && v.role !== keep.role && rank(v.role) >= rank(me.role)) throw new Error('Only an Overlord can make someone ' + v.role + '.');
        if (deact) throw new Error('Only an Overlord can deactivate a VE.');
        if (keep.roleSetBy && v.role !== keep.role) throw new Error('An Overlord set this role; only an Overlord can change it.');
      }
      if (j >= 0 && keep.role === 'Overlord' && keep.status !== 'Inactive' && (v.role !== 'Overlord' || v.status === 'Inactive') &&
          !db.manifest.some(function (x) { return x.call !== keep.call && x.role === 'Overlord' && x.status !== 'Inactive'; }))
        throw new Error('That would leave no active Overlord.');
      ['name', 'role', 'status', 'phone', 'email', 'notes'].forEach(function (f) {
        if (j >= 0 && String(keep[f] || '') !== String(v[f] || ''))
          (db.history = db.history || []).push({ at: new Date().toISOString(), call: v.call, field: f, old: keep[f] || '', 'new': v[f] || '', by: me.call });
      });
      var next = Object.assign({}, keep, v);
      if (v.status === 'Candidate') next.status = 'Active';
      next.exception = v.exception ? keep.exception || me.call + ' ' + centralDate() : '';
      delete next.roleFollowsChats;
      if (isOL && v.roleFollowsChats === true) next.roleSetBy = '';
      else if (isOL && (v.role !== (keep.role || 'VE') || (v.roleFollowsChats === false && !keep.roleSetBy))) next.roleSetBy = me.call + ' ' + centralDate();
      if (d.pin) {
        if (!can('ve.password')) throw new Error('Only an Overlord or Super Admin sets a VE\'s PIN by hand. Use Email New PIN, or have the VE send /pin to the bot.');
        if (!/^\d{4,12}$/.test(String(d.pin))) throw new Error('A PIN is 4 to 12 digits.');
        next.hasPin = true; next.pinSource = 'manual ' + me.call + ' ' + centralDate();
      }
      if (j >= 0) db.manifest[j] = next; else db.manifest.push(next);
      demoSave(db); return { ok: true };
    }
    if (action === 'pageout.list') {
      demoNeed('Admin');
      return { ok: true, pageouts: db.pageouts.slice().sort(function (a, b) { return b.sent < a.sent ? -1 : 1; }) };
    }
    if (action === 'pageout.send') {
      demoNeed('Admin');
      var po = Object.assign({ id: uid(), sent: new Date().toISOString(), by: me.call, responses: {} }, d.pageout);
      db.pageouts.push(po); demoSave(db);
      // Simulate a couple of VEs answering, so the log shows how replies arrive.
      setTimeout(function () {
        var db2 = demoDb(), p = db2.pageouts.filter(function (x) { return x.id === po.id; })[0];
        if (!p) return;
        p.recipients.slice(0, 3).forEach(function (c, k) { p.responses[c] = k === 1 ? 'no' : 'yes'; });
        demoSave(db2);
        if (!$('panel-pageout').hidden) loadPageouts();
      }, 5000);
      var tier = PO_TIERS[d.pageout.urgency] || PO_TIERS.Routine;
      return { ok: true, id: po.id, teamPage: tier.indexOf('hoip') >= 0,
        delivered: tier.indexOf('email') >= 0 ? d.pageout.recipients.length : 0, skipped: [] };
    }
    throw new Error('Unknown action: ' + action);
  }

  /* --------------------------------------------------------- sign in / out */
  /*
   * The top role's name (owner, 2026-12-16): only Super Admins and Overlords see the word "Overlord".
   * Everyone below Super Admin sees TOP_ROLE_NAME instead, everywhere on the page: labels, menus,
   * hints, tooltips and the server's messages. The stored role value is still "Overlord".
   */
  var TOP_ROLE_NAME = 'Chief Admin';
  var roleMaskOrig = new Map(), roleMaskOn = false, roleMaskObs = null;
  function roleMaskText(t) { return t.replace(/Overlord/g, TOP_ROLE_NAME); }
  function roleMaskNode(n) {
    if (n.nodeType === 3) {
      if (n.nodeValue.indexOf('Overlord') < 0) return;
      if (n.parentNode && n.parentNode.closest && n.parentNode.closest('[data-demo-role], script, style')) return;
      if (!roleMaskOrig.has(n)) roleMaskOrig.set(n, n.nodeValue);
      n.nodeValue = roleMaskText(n.nodeValue);
      return;
    }
    if (n.nodeType !== 1 || n.matches('script, style, [data-demo-role]')) return;
    ['title', 'placeholder', 'aria-label'].forEach(function (a) {
      var v = n.getAttribute(a);
      if (v && v.indexOf('Overlord') >= 0) { if (!roleMaskOrig.has(n)) roleMaskOrig.set(n, { attr: {} }); var o = roleMaskOrig.get(n); if (o.attr && !(a in o.attr)) o.attr[a] = v; n.setAttribute(a, roleMaskText(v)); }
    });
    var w = document.createTreeWalker(n, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT), x;
    while ((x = w.nextNode())) { if (x.nodeType === 3) roleMaskNode(x); else if (x.hasAttribute('title') || x.hasAttribute('placeholder') || x.hasAttribute('aria-label')) roleMaskAttrs(x); }
  }
  function roleMaskAttrs(n) {
    if (n.closest('[data-demo-role]')) return;
    ['title', 'placeholder', 'aria-label'].forEach(function (a) {
      var v = n.getAttribute(a);
      if (v && v.indexOf('Overlord') >= 0) { if (!roleMaskOrig.has(n)) roleMaskOrig.set(n, { attr: {} }); var o = roleMaskOrig.get(n); if (o.attr && !(a in o.attr)) o.attr[a] = v; n.setAttribute(a, roleMaskText(v)); }
    });
  }
  function roleMask() {
    var want = !!me && rank(ROLE_ALIAS[me.role] || me.role) < rank('Super Admin');
    if (want === roleMaskOn) return;
    roleMaskOn = want;
    if (want) {
      roleMaskNode(document.body);
      roleMaskObs = new MutationObserver(function (list) {
        list.forEach(function (m) {
          if (m.type === 'characterData') roleMaskNode(m.target);
          else if (m.type === 'attributes') roleMaskAttrs(m.target);
          else m.addedNodes.forEach(roleMaskNode);
        });
      });
      roleMaskObs.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['title', 'placeholder', 'aria-label'] });
    } else {
      if (roleMaskObs) roleMaskObs.disconnect(); roleMaskObs = null;
      roleMaskOrig.forEach(function (o, n) {   // put the real word back where the page has not redrawn it
        if (!n.isConnected) return;
        if (n.nodeType === 3) { if (n.nodeValue === roleMaskText(o)) n.nodeValue = o; }
        else Object.keys(o.attr || {}).forEach(function (a) { n.setAttribute(a, o.attr[a]); });
      });
      roleMaskOrig = new Map();
    }
  }
  function showSignedIn() {
    try { roleMask(); } catch (e) {}
    try { pushConnect(); } catch (e) {}
    $('vp-signin').hidden = true;
    $('vp-app').hidden = false;
    $('vp-signout').hidden = DEMO;
    var who = $('vp-who');
    who.hidden = false;
    var cls = me.role === 'Overlord' ? 'vp-role--overlord' : me.role === 'Super Admin' ? 'vp-role--superadmin' : me.role === 'Admin' ? 'vp-role--admin' : me.role === 'Team Lead' ? 'vp-role--lead' : '';
    who.innerHTML = '<strong>' + esc(me.call) + '</strong> <span class="vp-role ' + cls + '">' + esc(me.role) + '</span>' +
      (me.realRole && me.realRole !== me.role ? ' <span class="dash-tag">' + esc(me.realRole) + ', viewing as ' + esc(me.role) + '</span>' : '');
    // Only an Overlord gets View as (the server checks it too, and can only lower a role).
    var va = $('vp-viewas');
    if (va) { va.hidden = DEMO || !can('superadmin', me.realRole); $('vp-viewas-role').value = me.realRole === me.role ? '' : me.role; }
    document.querySelectorAll('[data-demo-role]').forEach(function (b) {
      b.setAttribute('aria-pressed', String(b.getAttribute('data-demo-role') === me.role));
    });
    document.querySelectorAll('.vp-tab').forEach(function (t) {
      t.hidden = rank(me.role) < rank(t.getAttribute('data-min-role'));
    });
    var current = document.querySelector('.vp-tab[aria-selected="true"]');
    if (!current || current.hidden) selectTab($('tab-session'));
    else selectTab(current);
    if (rank(me.role) >= 1) refreshBoardCount();
    if (rank(me.role) >= 2) refreshManifestCount();
    // Everyone starts as VELP (owner, 2026-12-09) until they choose another function.
    if (!myPick.get()) { myPick.set('VELP'); onMyFunc(); }
    pickLocalTz(); tick();
    screenOptions();
    if ($('vp-sched-dispos')) $('vp-sched-dispos').hidden = !can('disposition');
    if (typeof work !== 'undefined' && work) applyLayout();
    renderInfo(); renderMyRoom(); sessRender();
    vetaskToday('signin');
  }
  function showSignIn(msg) {
    $('vp-app').hidden = true;
    $('vp-who').hidden = true;
    $('vp-signout').hidden = true;
    $('vp-signin').hidden = false;
    say($('vp-signin-status'), msg || '', msg ? 'error' : '');
    $('vp-call').focus();
  }
  function signOut(msg) {
    try { pushClose(); } catch (e) {}
    token = null; me = null; viewAs = ''; store.del(SS, 'vp-viewas');
    try { roleMask(); } catch (e) {}
    store.del(SS, 'vp-token'); store.del(LS, 'vp-token');
    showSignIn(msg);
  }
  $('vp-signin-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var c = $('vp-call').value.trim().toUpperCase(), p = $('vp-pin').value.trim();
    if (!c || !p) { say($('vp-signin-status'), 'Enter your callsign and PIN.', 'error'); return; }
    say($('vp-signin-status'), 'Signing in…');
    call('signin', { call: c, pin: p }).then(function (res) {
      token = res.token; me = res.user; viewAs = ''; store.del(SS, 'vp-viewas');
      store.set(SS, 'vp-token', token);
      if (settings.remember) store.set(LS, 'vp-token', token);
      $('vp-pin').value = '';
      showSignedIn(); loginDefaults();
    }).catch(function (err) { say($('vp-signin-status'), err.message, 'error'); });
  });
  $('vp-signout').addEventListener('click', function () { logEvent('signout', 'Signed out', ''); signOut(); });

  $('vp-viewas-role').addEventListener('change', function () {
    var want = $('vp-viewas-role').value, was = me ? me.role : '';
    viewAs = want; store.set(SS, 'vp-viewas', want);
    call('me').then(function (res) {
      me = res.user;
      logEvent('viewas', want ? 'Viewing as ' + want : 'Back to own view', 'from ' + was);
      showSignedIn();
      if (!$('panel-session').hidden) loadSchedule();
    }).catch(function (err) { say($('vp-checkin-status'), err.message, 'error'); });
  });

  if (DEMO) {
    $('vp-demo').hidden = false;
    document.querySelectorAll('[data-demo-role]').forEach(function (b) {
      b.addEventListener('click', function () {
        store.set(LS, 'vp-demo-role', b.getAttribute('data-demo-role'));
        call('me').then(function (res) {
          me = res.user;
          var db = demoDb();
          (db.audit = db.audit || []).push({ at: new Date().toISOString(), call: me.call, name: me.name, role: me.role, action: 'signin', what: 'Signed in', details: 'demo: View as ' + me.role });
          demoSave(db);
          showSignedIn(); loginDefaults();
        });
      });
    });
    $('vp-demo-reset').addEventListener('click', function () {
      store.del(LS, 'vp-demo-db');
      demoDb();
      refreshActive();
      if (rank(me.role) >= 1) refreshBoardCount();
      if (rank(me.role) >= 2) refreshManifestCount();
    });
  }

  /* --------------------------- Overlord History tab and the Exam Notes window */
  // Added from here so the page needs no change of its own (owner, 2026-12-09).
  (function addHistoryTab() {
    if ($('tab-history')) return;
    var after = $('tab-activity');
    after.insertAdjacentHTML('afterend', '<button type="button" class="vp-tab" role="tab" id="tab-history" aria-controls="panel-history" aria-selected="false" data-min-role="Overlord" hidden>History</button>');
    $('panel-activity').insertAdjacentHTML('afterend',
      '<section class="vp-panel" id="panel-history" role="tabpanel" aria-labelledby="tab-history" tabindex="-1" hidden>' +
      '<div class="vp-toolbar">' +
        '<div class="vp-field"><label class="dash-label" for="vp-his-from">From</label><input class="dash-input" id="vp-his-from" type="date"></div>' +
        '<div class="vp-field"><label class="dash-label" for="vp-his-to">To</label><input class="dash-input" id="vp-his-to" type="date"></div>' +
        '<div class="vp-field"><label class="dash-label" for="vp-his-src">Record</label><select class="dash-input dash-select" id="vp-his-src">' +
          '<option value="">All Records</option><option value="note">Exam Notes</option><option value="activity">Portal Activity</option>' +
          '<option value="profile">VE Profile Changes</option><option value="sheet">Applicant Sheet Changes (Bot)</option></select></div>' +
        '<div class="vp-field"><label class="dash-label" for="vp-his-ve">By</label><select class="dash-input dash-select" id="vp-his-ve"><option value="">Everyone</option></select></div>' +
        '<div class="vp-field" style="flex:1 1 14rem"><label class="dash-label" for="vp-his-q">Search</label>' +
          '<input class="dash-input" id="vp-his-q" type="search" placeholder="Applicant, callsign, note, change…" autocomplete="off"></div>' +
        '<div class="vp-toolbar__end"><span class="vp-sync" id="vp-his-sync" role="status" aria-live="polite"></span>' +
          '<button type="button" class="btn" id="vp-his-refresh">Refresh</button><button type="button" class="btn" id="vp-his-export">Export CSV</button></div>' +
      '</div>' +
      '<div class="dash-card"><div class="dash-card__head"><h2 id="vp-his-h">History</h2><span><span class="vp-role vp-role--overlord">Overlord view</span> <span class="dash-tag" id="vp-his-tag"></span></span></div>' +
        '<div class="vp-table-wrap vp-act-wrap"><table class="vp-table vp-table--stack" aria-labelledby="vp-his-h">' +
          '<thead><tr><th scope="col">When (CT)</th><th scope="col">Record</th><th scope="col">By</th><th scope="col">What</th><th scope="col">Details</th></tr></thead>' +
          '<tbody id="vp-his-body"></tbody></table></div>' +
        '<p class="dash-hint">Every Exam Note, every portal action, every change to a VE profile, and every change the PARC bot made to the Applicants tab, with who made it and when. ' +
          'Nothing here can be edited or deleted from the portal.</p></div></section>');
    document.body.insertAdjacentHTML('beforeend',
      '<dialog class="dash-dialog vp-dialog--wide" id="vp-notes" aria-labelledby="vp-notes-h">' +
        '<div class="dash-card__head"><h2 id="vp-notes-h">Exam Notes</h2></div>' +
        '<p class="dash-hint" id="vp-notes-sub"></p>' +
        '<ol class="vp-obs__list" id="vp-notes-list"></ol>' +
        '<label class="dash-label" for="vp-notes-text">Add a Note</label>' +
        '<textarea class="dash-input vp-obs__text" id="vp-notes-text" rows="3" maxlength="1000" placeholder="Saved to the exam record and the Applicants sheet with your callsign, name and the time."></textarea>' +
        '<p class="dash-status" id="vp-notes-status" role="status" aria-live="polite"></p>' +
        '<div class="dash-row"><button type="button" class="btn" id="vp-notes-add">Add Note</button>' +
          '<button type="button" class="btn btn--primary" id="vp-notes-close">Close</button></div>' +
      '</dialog>');
    // The Applicant window (Session Board) can add notes too, before or after the exam.
    var crewObs = $('vp-crew-obs');
    if (crewObs) crewObs.insertAdjacentHTML('afterend',
      '<div class="vp-crew__note"><label class="sr-only" for="vp-crew-note">New exam note</label>' +
      '<textarea class="dash-input vp-obs__text" id="vp-crew-note" rows="2" maxlength="1000" placeholder="Add a note to this exam. Saved with your callsign, name and the time."></textarea>' +
      '<button type="button" class="btn" id="vp-crew-note-add">Add Note</button></div>');
  })();

  /*
   * Next Available is gone (owner, 2026-12-19: "it will not work for us"). It hid times on PARC's calendar
   * page only, while Calendly kept taking bookings in the pushed hours. Its tab, panel, header chip and
   * Quick Guide sentence come off the page here, before the tab list is built, so the page in service
   * needs no change. Old pushes still read properly in the Activity Log.
   */
  ['tab-calendar', 'panel-calendar', 'vp-cal-chip'].forEach(function (id) { var n = $(id); if (n && n.parentNode) n.parentNode.removeChild(n); });
  /* The Authorize button in Exam Details is gone too (owner, 2026-12-21). The bot could only post the
     request to the session chat; Start exam… is where a start is allowed. Old requests still read in the log. */
  (function () { var n = $('vp-authorize'); if (n && n.parentNode) n.parentNode.removeChild(n); })();
  (function () {
    var said = 'Next Available pushes the earliest bookable time 1 to 12 hours ahead, or to 5:00 AM the next morning (DAY), never past 5:00 AM the next morning. ';
    qsa('#dash-help p').forEach(function (p) { if (p.innerHTML.indexOf(said) >= 0) p.innerHTML = p.innerHTML.replace(said, ''); });
  })();

  /* ------------------------------------------------------------------ tabs */
  var tabs = Array.prototype.slice.call(document.querySelectorAll('.vp-tab'));
  function selectTab(tab) {
    tabs.forEach(function (t) {
      var on = t === tab;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
      $(t.getAttribute('aria-controls')).hidden = !on;
    });
    placeAlerts();
    refreshActive();
  }
  /* The alarm banners: right above the Room Status Bar on Session (pinned with it), at the top elsewhere. */
  function placeAlerts() {
    var onSession = !!document.querySelector('#tab-session[aria-selected="true"]');
    var to = $(onSession ? 'vp-alerts-rooms' : 'vp-alerts-top');
    if (!to) return;   // the page in service before 2026-12-15 has no banner holders
    ['vp-tk-alert', 'vp-sa-alert'].forEach(function (id) { var x = $(id); if (x && x.parentNode !== to) to.appendChild(x); });
  }
  placeAlerts();
  function refreshActive() {
    if (!me) return;
    var id = (document.querySelector('.vp-tab[aria-selected="true"]') || {}).id;
    if (id === 'tab-session') { loadSchedule(); loadObs(); }
    if (id === 'tab-board') loadBoard();
    if (id === 'tab-phonebook') loadPhonebook();
    if (id === 'tab-manifest') loadManifest();
    if (id === 'tab-pageout') { loadPageoutForm(); loadPageouts(); }
    if (id === 'tab-activity') loadActivity();
    if (id === 'tab-history') loadHistory();
    if (id === 'tab-profile') loadProfile();
  }
  tabs.forEach(function (t) {
    t.addEventListener('click', function () { selectTab(t); });
    t.addEventListener('keydown', function (e) {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      var vis = tabs.filter(function (x) { return !x.hidden; });
      var i = vis.indexOf(t) + (e.key === 'ArrowRight' ? 1 : -1);
      var n = vis[(i + vis.length) % vis.length];
      selectTab(n); n.focus();
    });
  });

  /* ---------------------------------------------------------- theme, clocks */
  function isDark() {
    var t = document.documentElement.getAttribute('data-theme');
    return t ? t === 'dark' : window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches;
  }
  function syncThemeBtn() { $('dash-theme').setAttribute('aria-pressed', String(isDark())); }
  $('dash-theme').addEventListener('click', function () {
    var t = isDark() ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', t);
    try { localStorage.setItem('parc-theme', t); } catch (e) {}
    try { window.dispatchEvent(new CustomEvent('parc-themechange', { detail: t })); } catch (e) {}
    syncThemeBtn();
  });
  syncThemeBtn();

  /*
   * If this computer's clock is wrong, the portal goes by the server's clock:
   * every server answer carries its time, and the clocks and shared stopwatches
   * use the difference. A difference under 20 seconds is ignored.
   */
  var clockSkew = 0;
  function nowMs() { return Date.now() + clockSkew; }
  function noteServerTime(server, sent, got) {
    if (got - sent > 10000) return;                    // too slow an answer to judge by
    var off = server - (sent + got) / 2;
    clockSkew = Math.abs(off) < 20000 ? 0 : Math.round(off);
    var n = $('vp-clock-skew');
    if (n) {
      n.hidden = !clockSkew;
      var m = Math.round(Math.abs(clockSkew) / 60000);
      n.textContent = 'This computer\'s clock is ' + (m ? m + ' min' : Math.round(Math.abs(clockSkew) / 1000) + ' s') + (clockSkew > 0 ? ' slow' : ' fast') + '. Corrected.';
    }
  }
  var fmtCache = {};
  function fmt(tz, opts) {
    var k = tz + JSON.stringify(opts);
    return fmtCache[k] || (fmtCache[k] = new Intl.DateTimeFormat('en-US', Object.assign({ timeZone: tz }, opts)));
  }
  var deviceTz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  /** VE Local Time: the zone the VE chose in Workspace Settings, otherwise this device's. */
  function validTz(tz) { try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch (e) { return false; } }
  var localTz = settings.tz && validTz(settings.tz) ? settings.tz : deviceTz;
  /* My Settings' time zone names as zones; "Other" has none. My Settings is kept on the
     server, so a VE who ticks "Use this time zone for VE Local Time" keeps it on every
     browser and reload (W3VF, 2026-12-09). Otherwise Workspace Settings, then the device. */
  var PROFILE_TZ = { Eastern: 'America/New_York', Central: 'America/Chicago', Mountain: 'America/Denver', Arizona: 'America/Phoenix',
    Pacific: 'America/Los_Angeles', Alaska: 'America/Anchorage', Hawaii: 'Pacific/Honolulu' };
  function profileTz() { return (me && me.tzLocal && PROFILE_TZ[me.tz]) || ''; }
  function pickLocalTz() { localTz = profileTz() || (settings.tz && validTz(settings.tz) ? settings.tz : deviceTz); }
  function tzAbbr(tz, d) {
    var p = fmt(tz, { timeZoneName: 'short' }).formatToParts(d).filter(function (x) { return x.type === 'timeZoneName'; })[0];
    return p ? p.value : '';
  }
  /* The pinned Room Status Bar sits below any pinned alarm banner, and table headings below the bar. */
  var d0tick = 0;
  function stickRooms() {
    var top = 0;   // the banners now ride inside the pinned block with the Room Status Bar
    var bar = $('vp-rooms'), root = document.documentElement.style;
    root.setProperty('--vp-stick-top', top + 'px');
    root.setProperty('--vp-stick-under', (bar && !bar.hidden && bar.offsetHeight ? top + bar.offsetHeight : 0) + 'px');
    // The whole pinned block (alarm banners + Room Status Bar): the Tracker/Setup column pins below it.
    var stk = $('vp-stick');
    root.setProperty('--vp-stick-h', (stk && stk.offsetHeight ? stk.offsetHeight : 0) + 'px');
    var tlp = $('vp-tl');
    root.setProperty('--vp-tl-sticky-h', (tlp && !tlp.hidden && tlp.classList.contains('is-sticky') ? tlp.offsetHeight + 4 : 0) + 'px');
    var cur = $('vp-cur');
    root.setProperty('--vp-cur-h', (cur && cur.offsetHeight ? cur.offsetHeight : 0) + 'px');
  }
  window.addEventListener('resize', stickRooms);
  function tick() {
    try {
      sessRender(); stickRooms();
      if (me && vetaskDay && centralDate(new Date(nowMs())) !== vetaskDay) vetaskToday('day');   // the calendar day turned
      if (me && !(d0tick++ % 15)) { slotAdvance(); slotCheck(); }
      if (me && !(d0tick % 2)) taskCheck();
    } catch (e) {}
    var d = new Date(nowMs());
    var hms = function (tz) { return fmt(tz, { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).format(d); };
    var ymd = function (tz) { return fmt(tz, { year: 'numeric', month: '2-digit', day: '2-digit' }).format(d); };
    var parcDay = ymd(CENTRAL);
    if (me) followClock();
    $('vp-clock-date').textContent = fmt(CENTRAL, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }).format(d);
    [['central', CENTRAL], ['local', localTz], ['utc', 'UTC']].forEach(function (c) {
      var t = $('dash-' + c[0] + '-time');
      // PARC Time and Zulu are 24-hour. VE Local Time leads with 12-hour, 24-hour under it.
      if (c[0] === 'local') {
        t.textContent = fmt(c[1], { hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true }).format(d);
        $('dash-local-alt').textContent = hms(c[1]) + ' (24 h)';
      } else t.textContent = hms(c[1]) + (c[0] === 'utc' ? 'Z' : '');
      t.setAttribute('datetime', d.toISOString());
      var zone = $('dash-' + c[0] + '-zone');
      if (zone) {
        zone.textContent = tzAbbr(c[1], d) + (c[0] === 'local' && localTz !== deviceTz ? ' · set' : '');
        zone.title = c[1] + (c[0] === 'local' ? (profileTz() ? ' (from My Settings)' : settings.tz ? ' (chosen in Settings)' : ' (this device)') : '');
      }
      // Show a day only where it is not PARC's day, e.g. UTC after 6 PM Central.
      $('dash-' + c[0] + '-day').textContent = ymd(c[1]) === parcDay ? '' : fmt(c[1], { weekday: 'short', month: 'short', day: 'numeric' }).format(d);
    });
    swRender();
    tickLive();
    tickTMinus();
    tkTick();
    saTick();
    if (boardHasRunning && !$('panel-board').hidden) renderBoard();
  }

  /* ------------------------------------------------------ session workspace */
  var ws = store.get(wsArea(), 'vp-ws', null) || {};
  ws.sw = ws.sw || { acc: 0, since: null };
  function saveWs() { store.set(wsArea(), 'vp-ws', ws); }

  var el = {
    date: $('vp-session-date'), slot: $('vp-session-slot'), myRoom: $('vp-my-room'), myFunc: $('vp-my-func'),
    examFunc: $('vp-exam-func'), examRoom: $('vp-exam-room'), meta: $('vp-now-meta'),
    applicant: $('dash-applicant'), score: $('dash-score'), scoreLabel: $('dash-score-label'),
    swTime: $('dash-sw-time'), swState: $('dash-sw-state'), swToggle: $('dash-sw-toggle'), swReset: $('dash-sw-reset'),
    status: $('dash-status'), last: $('dash-last'), copyLast: $('dash-copy-last'), notes: $('dash-notes'), sync: $('vp-sync'),
    sq: $('vp-sq'), sqOther: $('vp-sq-other'), sqFrom: $('vp-sq-from'), age: $('vp-age')
  };
  /** Age for the copied result: the number if under 19, otherwise "--". */
  function ageOut(a) { a = parseInt(a, 10); return a > 0 && a < 19 ? String(a) : '--'; }
  function sqValue() {
    if (el.sq.value !== 'OTHER') return el.sq.value;
    var t = el.sqOther.value.trim();
    return t ? 'OTHER:' + t : '';
  }
  function syncSq() {
    var other = el.sq.value === 'OTHER';
    el.sq.classList.toggle('is-needed', !el.sq.value);
    el.sqOther.hidden = !other;
    el.sqOther.classList.toggle('is-needed', other && !el.sqOther.value.trim());
    el.sqFrom.hidden = !ws.sqFrom;
    el.sqFrom.textContent = ws.sqFrom ? 'Entered by ' + ws.sqFrom + '. Change it if the applicant says otherwise.' : '';
    if (typeof renderInfo === 'function' && $('vp-info-body')) renderInfo();
  }
  function setSq(v, from) {
    v = String(v || '');
    ws.sq = v; ws.sqFrom = v ? (from || '') : '';
    if (v.indexOf('OTHER:') === 0) { el.sq.value = 'OTHER'; el.sqOther.value = v.slice(6); }
    else { el.sq.value = SQ.some(function (x) { return x[0] === v; }) ? v : ''; el.sqOther.value = ''; }
    syncSq();
  }
  fillSelect(el.slot, SESSIONS.map(function (s) { return [s[0], sessionLabel(s[0])]; }));
  fillSelect(el.myRoom, ROOM_OPTS);
  fillSelect(el.examRoom, ROOM_OPTS);
  fillSelect(el.myFunc, FUNC_OPTS, 'Choose…');
  fillSelect(el.examFunc, FUNC_OPTS, 'Same as session');
  // The date and session come from the clock (owner, 2026-12-09); only an applicant still
  // loaded keeps the day and session they were loaded under, since their result is filed there.
  ws.slot = slotCode(ws.slot);
  var held = (ws.bookingId || ws.recId) && ws.date >= centralDate(new Date(Date.now() - 86400000)) && SESSION_NAME[ws.slot];
  el.date.value = held ? ws.date : centralDate();
  el.slot.value = held ? ws.slot : defaultSlot();
  var clockAt = centralDate() + '|' + defaultSlot();
  /**
   * When the clock passes into another session (or day), the Exam screen moves to it,
   * unless an applicant is loaded. A VE may look at another session in between.
   */
  function followClock(force) {
    var now = centralDate() + '|' + defaultSlot();
    if (now === clockAt && !force) return;
    clockAt = now;
    if (ws.bookingId || ws.recId) return;
    var p = now.split('|');
    if (el.date.value === p[0] && el.slot.value === p[1]) return;
    var newDay = el.date.value !== p[0];
    el.date.value = p[0]; el.slot.value = p[1];
    jumpPending = true;
    if (newDay) loadSchedule(); else { renderSchedule(); renderInfo(); }
  }
  el.myRoom.value = ROOMS.indexOf(ws.myRoom) >= 0 ? ws.myRoom : 'RM0';
  /**
   * A function select with MULTI: choosing MULTI shows a tick box for every
   * function, and the value becomes the ticked codes joined with "+".
   */
  function funcPicker(sel, box, onChange) {
    box.insertAdjacentHTML('beforeend', '<div class="vp-multi__boxes">' + FUNCS.map(function (f) {
      return '<label class="vp-chip" title="' + esc(f[1]) + '"><input type="checkbox" value="' + f[0] + '"><span>' + f[0] + '</span>' +
        '<span class="vp-chip__name">' + esc(f[1]) + '</span></label>';
    }).join('') + '</div>');
    var boxes = box.querySelectorAll('input[type="checkbox"]');
    function sync() { box.hidden = sel.value !== 'MULTI'; }
    var api = {
      get: function () {
        if (sel.value !== 'MULTI') return sel.value;
        return Array.prototype.filter.call(boxes, function (b) { return b.checked; }).map(function (b) { return b.value; }).join('+');
      },
      set: function (v) {
        var l = funcList(v);
        if (l.length > 1 || v === 'MULTI') sel.value = 'MULTI'; else sel.value = l[0] || '';
        Array.prototype.forEach.call(boxes, function (b) { b.checked = l.length > 1 && l.indexOf(b.value) >= 0; });
        sel.dataset.was = sel.value === 'MULTI' ? '' : sel.value;
        sync();
      },
      multi: function () { return sel.value === 'MULTI'; }
    };
    sel.addEventListener('change', function () {
      // Going to MULTI keeps the function already chosen ticked.
      if (sel.value === 'MULTI' && !api.get() && sel.dataset.was) {
        Array.prototype.forEach.call(boxes, function (b) { b.checked = b.value === sel.dataset.was; });
      }
      sel.dataset.was = sel.value === 'MULTI' ? '' : sel.value;
      sync(); if (onChange) onChange();
    });
    box.addEventListener('change', function () { if (onChange) onChange(); });
    return api;
  }
  // The Sign button is gone (owner, 2026-12-07): VELP says a VE will sign. An old saved "sign" becomes VELP.
  var myPick = funcPicker(el.myFunc, $('vp-my-multi'), function () { onMyFunc(); });
  myPick.set(funcWithSign(ws.myFunc, ws.mySign));
  el.examRoom.value = ROOMS.indexOf(ws.examRoom) >= 0 ? ws.examRoom : el.myRoom.value;
  var examPick = funcPicker(el.examFunc, $('vp-exam-multi'), function () { onExamFunc(); });
  examPick.set(funcWithSign(ws.examFunc, ws.examFunc && ws.examSign));
  el.applicant.value = ws.applicant || '';
  el.age.value = ws.age == null ? '' : ws.age;
  /*
   * Deleting a misentered age takes two steps (owner, 2026-12-17), Super Admin and up only: click the
   * word "Age" above the Age box (Setup or Exam Details), then "Delete age" in the box that asks. The age is taken off the applicant
   * everywhere (and off their results) until someone enters a new one. A blank Age box alone never
   * deletes a saved age.
   */
  function ageBooking(where) { return where === 'su' ? (suOpen ? bookings.filter(function (b) { return b.id === suOpen.id; })[0] || suOpen : null) : bookings.filter(function (b) { return b.id === ws.bookingId; })[0]; }
  function ageDelRender() {
    var sa = can('age.delete'), sb = ageBooking('su'), eb = ageBooking('ex');
    [['vp-su-agelbl', sb], ['vp-agelbl', eb]].forEach(function (x) {
      var l = $(x[0]); if (!l) return;
      var on = sa && x[1] && x[1].age != null;
      l.classList.toggle('is-agedel', !!on);
      l.title = on ? 'Click to delete this age (asks first)' : '';
    });
  }
  function ageDelete(where) {
    var b = ageBooking(where); if (!b || b.age == null) return;
    var was = b.age, nm = b.name || 'this applicant';
    ask('Delete age?', '<p>Delete the age <b>' + esc(String(was)) + '</b> for <b>' + esc(nm) + '</b>?</p>' +
      '<p>It is taken off this applicant everywhere (Session Applicants, Tracker, Setup, Exam Details and their results) until someone enters a new age.</p>', 'Delete age')
      .then(function (yes) {
        if (!yes) return;
        return call('applicant.ageclear', { bookingId: b.id, applicant: nm, was: was }).then(function () {
          bookings.forEach(function (x) { if (x.id === b.id) { x.age = null; x.ageCleared = true; } });
          if (suOpen && b.id === suOpen.id) { suOpen.age = null; suOpen.ageCleared = true; $('vp-su-age').value = ''; }
          if (b.id === ws.bookingId) { el.age.value = ''; ws.age = null; if (ws.meta) ws.meta.age = null; saveWs(); if (ws.recId) reportProgress(); }
          renderSchedule(); renderMyRoom(); ageDelRender();
          say(where === 'su' ? $('vp-su-status') : el.status, 'Age ' + was + ' deleted for ' + nm + '.', 'ok');
        });
      })
      .catch(function (err) { say(where === 'su' ? $('vp-su-status') : el.status, err.message, 'error'); });
  }
  [['vp-su-agelbl', 'su'], ['vp-agelbl', 'ex']].forEach(function (x) {
    if (!$(x[0])) return;   // the page before 2026-12-17 has no Age labels to click
    $(x[0]).addEventListener('click', function (e) {
      if (!$(x[0]).classList.contains('is-agedel')) return;   // others: the label just focuses the box
      e.preventDefault(); ageDelete(x[1]);
    });
  });
  el.age.addEventListener('input', function () {
    ws.age = el.age.value === '' ? null : +el.age.value; el.age.removeAttribute('aria-invalid'); saveWs();
  });
  el.age.addEventListener('change', function () {
    if (ws.recId) reportProgress();
    // An age entered here is the age everywhere (owner, 2026-12-13).
    var a = parseInt(el.age.value, 10);
    if (ws.bookingId && a >= 1 && a <= 120) {
      if (ws.meta) ws.meta.age = a;
      bookings.forEach(function (b) { if (b.id === ws.bookingId) { b.age = a; delete b.ageCleared; } });
      renderSchedule(); renderMyRoom(); ageDelRender();
      call('applicant.age', { bookingId: ws.bookingId, applicant: el.applicant.value.trim(), age: a }).catch(function (err) { say(el.status, err.message, 'error'); });
    }
  });
  el.score.value = ws.score == null ? '' : ws.score;
  el.notes.value = ws.notes || '';
  el.last.value = ws.last || '';
  el.copyLast.disabled = !ws.last;
  qsa('input[name="dash-exam"]').forEach(function (r) { r.checked = r.value === (ws.exam || 'KT'); });

  setSq(ws.sq, ws.sqFrom);
  function onSq() {
    ws.sq = sqValue(); ws.sqFrom = '';
    el.sq.removeAttribute('aria-invalid'); el.sqOther.removeAttribute('aria-invalid');
    syncSq(); saveWs();
  }
  el.sq.addEventListener('change', function () {
    onSq();
    if (el.sq.value === 'OTHER') el.sqOther.focus();
    if (ws.recId) reportProgress();
  });
  el.sqOther.addEventListener('input', onSq);
  el.sqOther.addEventListener('change', function () { if (ws.recId) reportProgress(); });
  function exam() { return (qs('input[name="dash-exam"]:checked') || {}).value || 'KT'; }
  function syncExam() {
    try { authRender(); } catch (e) {}
    var x = EXAMS[exam()];
    el.scoreLabel.textContent = 'Correct / ' + x.out;
    el.score.max = x.out;
    ws.exam = exam(); saveWs();
  }
  syncExam();

  ['date', 'slot', 'applicant', 'score', 'notes'].forEach(function (k) {
    el[k].addEventListener('input', function () {
      ws[k] = k === 'score' ? (el.score.value === '' ? null : +el.score.value) : el[k].value;
      if (k === 'score') el.score.removeAttribute('aria-invalid');
      saveWs();
    });
    el[k].addEventListener('change', function () {
      if ((k === 'applicant' || k === 'date' || k === 'slot') && ws.recId) reportProgress();
    });
  });
  qsa('input[name="dash-exam"]').forEach(function (r) {
    r.addEventListener('change', function () { syncExam(); if (ws.recId) reportProgress(); });
  });

  function swElapsed() { return (ws.sw.acc || 0) + (ws.sw.since ? (Date.now() - ws.sw.since) / 1000 : 0); }
  function swRender() {
    var running = !!ws.sw.since, e = swElapsed();
    el.swTime.textContent = fmtDur(e);
    el.swState.textContent = running ? 'Running' : e > 0 ? 'Paused' : 'Ready';
    el.swToggle.textContent = running ? 'Pause' : e > 0 ? 'Resume' : 'Start Stopwatch';
    el.swReset.disabled = running || e === 0;
    if ($('dash-sw-set')) { $('dash-sw-set').disabled = running; $('dash-sw-apply').disabled = running; }
  }
  /** "12:30", "1:02:05" or whole minutes ("12") -> seconds; null if it cannot be read. */
  /*
   * The typed exam time (owner, 2026-12-12): digits only, filled from the right like a
   * microwave, shown as 00:00 and as h:mm:ss once an hour is typed; 0:00:00 to 9:59:59.
   */
  var swDigits = '';
  function swShow() {
    var d = ('00000' + swDigits).slice(-5), h = d.charAt(0), mm = d.slice(1, 3), ss = d.slice(3);
    return swDigits.length > 4 ? h + ':' + mm + ':' + ss : mm + ':' + ss;
  }
  function parseDur() {
    var d = ('00000' + swDigits).slice(-5), h = +d.charAt(0), m = +d.slice(1, 3), sec = +d.slice(3);
    if (sec > 59 || (h > 0 && m > 59)) return null;
    return h * 3600 + m * 60 + sec;
  }
  if ($('dash-sw-set')) {
    var swIn = $('dash-sw-set');
    swIn.value = '00:00';
    swIn.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === 'Tab' || e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      if (/^\d$/.test(e.key) && swDigits.length < 5) swDigits = (swDigits + e.key).replace(/^0+(?=\d)/, '');
      else if (e.key === 'Backspace') swDigits = swDigits.slice(0, -1);
      else if (e.key === 'Delete' || e.key === 'Escape') swDigits = '';
      swIn.value = swShow(); swIn.removeAttribute('aria-invalid');
    });
    swIn.addEventListener('beforeinput', function (e) {   // phones send digits here, not as keys
      if (e.inputType === 'insertText' || e.inputType === 'deleteContentBackward') {
        e.preventDefault();
        if (e.inputType === 'deleteContentBackward') swDigits = swDigits.slice(0, -1);
        else (e.data || '').replace(/\D/g, '').split('').forEach(function (c) { if (swDigits.length < 5) swDigits = (swDigits + c).replace(/^0+(?=\d)/, ''); });
        swIn.value = swShow();
      }
    });
    swIn.addEventListener('paste', function (e) {
      e.preventDefault();
      swDigits = ((e.clipboardData || window.clipboardData).getData('text') || '').replace(/\D/g, '').replace(/^0+/, '').slice(-5);
      swIn.value = swShow();
    });
    swIn.addEventListener('focus', function () { setTimeout(function () { swIn.setSelectionRange(swIn.value.length, swIn.value.length); }, 0); });
  }
  // BUG-03 / FR-04: a time typed by hand when the stopwatch was not used. Logged, and shown on the Board.
  if ($('dash-sw-set-form')) $('dash-sw-set-form').addEventListener('submit', function (e) {
    e.preventDefault();
    if (!startOk()) { say(el.status, 'Choose Start ' + exam() + ' for this applicant before entering a time.', 'error'); return; }
    var input = $('dash-sw-set'), sec = parseDur();
    if (sec == null || sec <= 0) {
      input.setAttribute('aria-invalid', 'true'); input.focus();
      say(el.status, sec === 0 ? 'Type the exam time, for example 1 2 3 0 for 12:30.' : 'Seconds and minutes go up to 59. Check the time.', 'error');
      return;
    }
    input.removeAttribute('aria-invalid');
    var was = swElapsed();
    ws.sw = { acc: sec, since: null }; ws.timeTyped = true;
    logEvent('stopwatch', 'Set exam time by hand', (el.applicant.value.trim() || 'no name') + ' · ' + exam() + ' · ' + fmtDur(was) + ' to ' + fmtDur(sec));
    swDigits = ''; input.value = '00:00';
    saveWs(); swRender();
    if (ws.recId) reportProgress();
    say(el.status, 'Exam time set to ' + fmtDur(sec) + '.', 'ok');
  });
  el.swToggle.addEventListener('click', function () {
    // START only for an exam the eligibility check allowed (owner, 2026-12-15); pausing is always fine.
    if (!ws.sw.since && !startOk()) {
      say(el.status, el.applicant.value.trim() ? 'This load is for review only. Choose Start ' + exam() + ' first.' : 'Load an applicant first.', 'error');
      if (el.applicant.value.trim()) { var bk = bookings.filter(function (x) { return x.id === ws.bookingId; })[0] || null; openLoadDlg(bk, exam(), true); }
      return;
    }
    var was = ws.sw.since ? 'Paused stopwatch' : swElapsed() > 0 ? 'Resumed stopwatch' : 'Started stopwatch';
    logEvent('stopwatch', was, (el.applicant.value.trim() || 'no name') + ' · ' + exam() + ' · ' + fmtDur(swElapsed()));
    if (ws.sw.since) { ws.sw.acc = swElapsed(); ws.sw.since = null; shareTimer(); }
    else {
      if (swElapsed() === 0) ws.started = new Date().toISOString();   // the exam clock starts here, not at Load
      ws.sw.since = Date.now();
      var first = !ws.recId;
      if (first) { ws.recId = uid(); }
      if (first || ws.reported || !ws.recSent) reportProgress(); else shareTimer();
      // Timing an applicant puts them in this VE's room on the Room Status Bar.
      if (ws.bookingId) assignMe();
      // A walk-in has no booking: starting the stopwatch puts this VE on the exam's manifest.
      if (first && !ws.bookingId) assignMe(true);
      if (!el.applicant.value.trim()) say(el.status, 'Enter the applicant name so the Team Lead can see who is testing.', 'error');
    }
    saveWs(); swRender();
  });
  el.swReset.addEventListener('click', function () {
    logEvent('stopwatch', 'Reset stopwatch', (el.applicant.value.trim() || 'no name') + ' · ' + exam() + ' · was ' + fmtDur(swElapsed()));
    ws.sw = { acc: 0, since: null }; ws.timeTyped = false; saveWs(); swRender(); shareTimer();
  });
  /** Tell the server the stopwatch moved, so other VEs see it on Session Applicants. */
  function shareTimer() {
    if (!ws.recId || ws.reported) return;
    // Not on the server yet: the queued report carries the stopwatch with it.
    if (outbox.some(function (r) { return r.id === ws.recId; })) { reportProgress(); return; }
    call('exam.timer', { id: ws.recId, acc: Math.round(ws.sw.acc || 0), since: ws.sw.since ? ws.sw.since + clockSkew : null })
      .catch(function () { reportProgress(); });
  }

  /* Results waiting to reach the server: kept until it confirms them. */
  var outbox = store.get(LS, 'vp-outbox', []);
  function currentRec(status) {
    var x = EXAMS[exam()], score = el.score.value === '' ? null : +el.score.value;
    var rec = {
      id: ws.recId, date: el.date.value, slot: resultSlot(), room: el.examRoom.value, func: myExamFunc(),
      applicant: el.applicant.value.trim(), exam: exam(), started: ws.started || new Date().toISOString(),
      elapsed: status === 'In progress' ? null : Math.round(swElapsed()), score: status === 'In progress' ? null : score,
      out: x.out, status: status, bookingId: ws.bookingId || '', scheduled: ws.scheduled || '', sq: sqValue(),
      age: el.age.value === '' ? null : +el.age.value, timeTyped: !!ws.timeTyped,
      run: status === 'In progress' ? { acc: Math.round(ws.sw.acc || 0), since: ws.sw.since ? ws.sw.since + clockSkew : null } : null
    };
    if (rec.score != null) rec.passed = rec.score >= x.pass;
    if (status === 'Reported') rec.reported = new Date().toISOString();
    return rec;
  }
  function queue(rec) {
    // A Save + Copy that has not gone yet keeps its "send to Telegram" mark when a later
    // edit replaces it in the outbox, so the post is never lost.
    if (outbox.some(function (r) { return r.id === rec.id && r.post; }) && rec.status === 'Reported') rec.post = true;
    outbox = outbox.filter(function (r) { return r.id !== rec.id; });
    rec._q = Date.now();   // when it was queued: a result that waited too long is saved but not posted (flush)
    outbox.push(rec);
    store.set(LS, 'vp-outbox', outbox);
    flush();
  }
  /*
   * One result that the server keeps refusing must not hold back the rest (2026-12-21: from Dec 20 on, not
   * one of a VE's results reached the server, behind one that failed every time). A refusal that is about the
   * record itself is tried three times, then set aside in vp-outbox-held with the server's own words, and
   * the results behind it go on. Busy, no answer or no network are tried again as before, without limit.
   * A send that has had no answer for 90 seconds no longer blocks the next try (saving is by record id,
   * so a second copy changes nothing).
   */
  var flushing = false, flushAt = 0, outboxHeld = store.get(LS, 'vp-outbox-held') || [];
  function passing(err) {
    return !err || !err.code || err.code === 'busy' || err.code === 'busy-partial' ||
      /did not answer|fetch|network|load failed|timed? ?out|lock|try again|too many|exceeded/i.test(err.message || '');
  }
  function heldSay() {
    if (!outboxHeld.length) return;
    var h = outboxHeld[outboxHeld.length - 1];
    el.sync.innerHTML = '<span>' + esc(outboxHeld.length + ' result' + (outboxHeld.length > 1 ? 's' : '') + ' not reported: ' +
      (h.rec.applicant || 'no name') + ' ' + (h.rec.exam || '') + ' (' + h.why + ').') + '</span> <button type="button" class="btn" id="vp-held-retry">Try Again</button>';
    el.sync.className = el.sync.className.replace(/\bis-\w+/g, '').trim() + ' is-error';
  }
  document.addEventListener('click', function (e) {
    if (!e.target.closest('#vp-held-retry')) return;
    outbox = outboxHeld.map(function (h) { delete h.rec._fails; return h.rec; }).concat(outbox); outboxHeld = [];
    store.set(LS, 'vp-outbox', outbox); store.set(LS, 'vp-outbox-held', outboxHeld); flushing = false; flush();
  });
  function flush() {
    if (flushing && Date.now() - flushAt > 90000) flushing = false;
    if (flushing || !outbox.length || !me) return;
    flushing = true; flushAt = Date.now();
    say(el.sync, 'Sending to the Team Lead…');
    var rec = outbox[0];
    /*
     * Late results (2026-12-21): screens held results for up to two days behind a refused record, and the
     * VEs posted them in the chat by hand. A result queued over an hour ago (or before this version, with
     * no queue time) is saved on the exam record but not posted to the session chat.
     */
    var send = Object.assign({}, rec), late = !!send.post && !(rec._q && Date.now() - rec._q < 3600000);
    delete send._q; delete send._fails; if (late) send.post = false;
    (rec.drop ? call('results.drop', { id: rec.id }) : call('results.upsert', { rec: send })).then(function (res) {
      if (res && res.noted) {
        // Not the official timer: the server put this time in the applicant's Exam Notes instead (owner, 2026-12-15).
        ws.times = (ws.times || []).filter(function (t) { return t.id !== rec.id; }); if (ws.meta) ws.meta.times = ws.times.slice();
        if (ws.recId === rec.id) { ws.reported = false; }
        saveWs(); try { renderTimes(); loadObs(); } catch (e) {}
        say(el.status, 'Recorded in Exam Notes, not as the official time: ' + res.noted + '. Only the TIME VE in the applicant\'s room submits the official time.', 'error');
      }
      // Remove the record just sent, not outbox[0]: a newer version of it (or the report itself)
      // may have replaced it while it was on its way, and that one still has to go.
      outbox = outbox.filter(function (r) { return r !== rec; }); store.set(LS, 'vp-outbox', outbox);
      flushing = false;
      if (outbox.length) flush();
      else say(el.sync, rec.drop ? '' : rec.status === 'In progress' ? '✓ Team Lead sees: in progress'
        : '✓ Reported to the Team Lead' + (res && res.posted ? ' · ' + res.posted : ''), rec.drop ? '' : 'ok');
      if (late && rec.status === 'Reported' && !(res && res.noted)) say(el.sync, '✓ Saved for ' + (rec.applicant || 'the applicant') + '. It was sent late, so it was not posted to the session chat.', 'ok');
      if (!outbox.length) heldSay();   // anything set aside stays in view
      if (!$('panel-session').hidden) loadSchedule();
    }).catch(function (err) {
      flushing = false;
      if (err && err.code === 'notstarted') {   // never started: drop it, tell the VE
        outbox = outbox.filter(function (r) { return r.id !== rec.id; }); store.set(LS, 'vp-outbox', outbox);
        say(el.status, err.message, 'error'); if (outbox.length) flush(); return;
      }
      if (err && err.code === 'reset') {
        // An Admin reset this exam. Drop the stale report; the VE starts over.
        outbox = outbox.filter(function (r) { return r.id !== rec.id; }); store.set(LS, 'vp-outbox', outbox);
        if (ws.recId === rec.id) { ws.recId = null; ws.started = null; ws.reported = false; ws.sw = { acc: 0, since: null }; saveWs(); swRender(); }
        say(el.sync, err.message, 'error');
        if (outbox.length) flush();
        if (!$('panel-session').hidden) loadSchedule();
        return;
      }
      // A refused "remove the unstarted record" means the record was started or completed after all (a Team
      // Lead's Complete, for one): leaving it is right. On Dec 19 one of these held a VE's results for two days.
      if (rec.drop && !passing(err)) {
        outbox = outbox.filter(function (r) { return r !== rec; }); store.set(LS, 'vp-outbox', outbox);
        if (outbox.length) flush(); else { say(el.sync, '', ''); heldSay(); }
        return;
      }
      if (!passing(err)) {
        rec._fails = (rec._fails || 0) + 1;
        if (rec._fails >= 3) {
          outbox = outbox.filter(function (r) { return r !== rec; });
          outboxHeld.push({ rec: rec, why: err.message, at: new Date().toISOString() }); outboxHeld = outboxHeld.slice(-20);
          store.set(LS, 'vp-outbox', outbox); store.set(LS, 'vp-outbox-held', outboxHeld);
          logEvent('result-held', 'Result not reported', (rec.applicant || '') + ' · ' + (rec.exam || '') + ' · ' + err.message);
          if (ws.recId === rec.id && rec.status === 'Reported') say(el.status, 'Not reported: ' + err.message, 'error');
          if (outbox.length) flush(); else heldSay();
          return;
        }
        store.set(LS, 'vp-outbox', outbox);
      }
      say(el.sync, 'Not reported yet (' + ((err && err.message) || 'no answer') + '). Retrying…', 'error');
    });
  }
  setTimeout(heldSay, 0);
  setInterval(flush, 30000);
  window.addEventListener('online', flush);
  /** Anything done on this applicant beyond loading them: stopwatch, a typed time or a score. */
  function examStarted() { return !!(ws.sw.since || swElapsed() > 0 || el.score.value.trim() !== ''); }
  function reportProgress() {
    if (!ws.recId) return;
    if (!startOk() && !ws.recSent) return;   // nothing is recorded until the exam is started
    ws.recSent = true;
    queue(currentRec(ws.reported ? 'Reported' : 'In progress'));
  }

  /* ------------------------------------------------------------------
   * Exam times and Next Test (owner, 2026-12-13). Each SEND records one timed exam on the
   * applicant, in order, up to three. The next stopwatch is allowed only when that exam took
   * 10:00 or less AND scored 30 or more: Next Test turns green ("Timer"); otherwise it is
   * orange ("Ineligible") and starts nothing.
   * ------------------------------------------------------------------ */
  var NEXT_MAX_SECS = 600, NEXT_MIN_SCORE = 31, MAX_TIMES = 3;   // 10:00 or less and MORE than 30 (2026-12-15 courtesy rule)
  function timesHtml(t) {
    return '<ol class="vp-times vp-times--row">' + t.map(function (x, i) {
      return '<li><span class="vp-times__n">Exam ' + (i + 1) + '</span> ' + esc(x.exam || '') + ' <span class="mono">' + esc(fmtDur(x.secs)) + '</span>' +
        (x.score != null ? ' <strong class="mono">' + esc(x.score + '/' + x.out) + '</strong>' : '') +
        (x.corrected ? ' <button type="button" class="vp-corr" data-corr title="' + esc(corrText(x)) + '" aria-label="Corrected: ' + esc(corrText(x)) + '">✎</button>' : '') + '</li>';
    }).join('') + '</ol>';
  }
  function nextOk(t) { return !!t && t.secs > 0 && t.secs <= NEXT_MAX_SECS && t.score != null && t.score >= NEXT_MIN_SCORE; }
  function renderTimes() {
    var list = $('dash-times'), btn = $('dash-next'), t = ws.times || [];
    if (!list || !btn) return;   // the page in service before 2026-12-13 has no exam times or Next Test
    list.hidden = !t.length;
    list.innerHTML = t.map(function (x, i) {
      return '<li><span class="vp-times__n">Exam ' + (i + 1) + ':</span> ' + esc(x.exam) + ' <strong class="mono">' + esc(fmtDur(x.secs)) + '</strong> · ' +
        esc(x.score + '/' + x.out) + (ws.meta && ws.meta.pin ? ' <span class="vp-times__pin">PIN ' + esc(ws.meta.pin) + '</span>' : '') + '</li>';
    }).join('') + (t.length && ws.bookingId ? '<li class="vp-times__fix"><button type="button" class="btn vp-cxbtn" data-cx-own>✎ Correct exam…</button></li>' : '');
    var last = t[t.length - 1], sentNow = ws.reported && last;
    btn.hidden = !sentNow;
    if (!sentNow) return;
    var full = t.length >= MAX_TIMES, ok = nextOk(last) && !full;
    btn.disabled = !ok;
    btn.classList.toggle('is-ok', ok); btn.classList.toggle('is-no', !ok);
    $('dash-next-b').textContent = ok ? 'Timer' : full ? 'Max 3 times' : 'Ineligible';
    btn.title = ok ? 'Finished in ' + fmtDur(last.secs) + ' with ' + last.score + ': start the stopwatch for the next exam'
      : full ? 'This applicant has 3 exam times, the most there can be.'
      : 'Next Test needs 10:00 or less AND more than 30. This exam: ' + fmtDur(last.secs) + ', ' + last.score + '. An Admin or higher may override from Start exam….';
  }
  var NEXT_EXAM = { KT: 'AG', AG: 'AE' };   // the next element up; after Extra it stays Extra
  if ($('dash-next')) $('dash-next').addEventListener('click', function () {
    var t = ws.times || [], last = t[t.length - 1];
    if (!nextOk(last) || t.length >= MAX_TIMES) return;
    // Same applicant, a new exam record and a new stopwatch, running.
    var cur = exam(), nx = NEXT_EXAM[cur] && EXAMS[NEXT_EXAM[cur]] ? NEXT_EXAM[cur] : null;
    if (!nx) { var keys = Object.keys(EXAMS), i = keys.indexOf(cur); nx = keys[i + 1] || cur; }
    // Next Test goes through the same start checks (courtesy proceed); START begins the stopwatch.
    logEvent('next-test', 'Next Test', el.applicant.value.trim() + ' · ' + nx + ' (exam ' + (t.length + 1) + ')');
    var bk = bookings.filter(function (x) { return x.id === ws.bookingId; })[0] || null;
    openLoadDlg(bk, nx, true);
  });

  /** SEND: post the time and score, keep the applicant loaded. Returns the copy text, or null. */
  /** The form checks before a result is sent; each failure says what to fix. (Split from sendResult, 2026-12-21.) */
  function resultCheck() {
    var x = EXAMS[exam()], raw = el.score.value.trim(), score = +raw;
    if (raw === '' || !Number.isInteger(score) || score < 0 || score > x.out) {
      el.score.setAttribute('aria-invalid', 'true'); el.score.focus();
      say(el.status, 'Enter the number correct, 0 to ' + x.out + '.', 'error');
      return false;
    }
    if (!el.applicant.value.trim()) {
      el.applicant.setAttribute('aria-invalid', 'true'); el.applicant.focus();
      say(el.status, 'Enter the applicant name before reporting.', 'error');
      return false;
    }
    el.applicant.removeAttribute('aria-invalid');
    var ageRaw = el.age.value.trim();
    if (ageRaw !== '' && !(/^\d{1,3}$/.test(ageRaw) && +ageRaw >= 1 && +ageRaw <= 120)) {
      el.age.setAttribute('aria-invalid', 'true'); el.age.focus();
      say(el.status, 'Check the age, or leave it blank for an adult.', 'error');
      return false;
    }
    if (!sqValid(sqValue())) {
      var needText = el.sq.value === 'OTHER';
      (needText ? el.sqOther : el.sq).setAttribute('aria-invalid', 'true');
      (needText ? el.sqOther : el.sq).focus();
      say(el.status, needText ? 'Enter where the applicant heard about PARC (SQ Other).' : 'Choose the SQ before saving.', 'error');
      return false;
    }
    if (ws.sw.since) { ws.sw.acc = swElapsed(); ws.sw.since = null; }
    if (Math.round(swElapsed()) <= 0) {
      if ($('dash-sw-set')) { $('dash-sw-set').setAttribute('aria-invalid', 'true'); $('dash-sw-set').focus(); }
      say(el.status, 'Enter the exam time (Set Time), or use the stopwatch, before saving.', 'error');
      return false;
    }
    return true;
  }
  function sendResult() {
    if (!resultCheck()) return;
    var x = EXAMS[exam()], score = +el.score.value.trim(), ageRaw = el.age.value.trim();
    if (!ws.recId) { ws.recId = uid(); ws.started = new Date(Date.now() - swElapsed() * 1000).toISOString(); }
    var pass = score >= x.pass;
    // What gets copied and sent: Name | SQ | AGE | Time | Exam | Score
    var copy = [el.applicant.value.trim(), sqText(sqValue()), ageOut(ageRaw), fmtDur(swElapsed()), exam(), score + '/' + x.out].join(' | ');
    // The notes keep the full record.
    var line = utcStamp() + ' | ' + el.applicant.value.trim() + ' | ' + exam() + ' ' + x.name + ' | ' +
      fmtDur(swElapsed()) + ' | ' + score + '/' + x.out + ' ' + (pass ? 'PASS' : 'NOT PASSED') +
      ' | SQ ' + sqText(sqValue()) + ' | Age ' + ageOut(ageRaw) + ' | ' + el.slot.value + ' ' + el.examRoom.value + ' | VE ' + me.call + (myExamFunc() ? ' ' + myExamFunc() : '');
    // Line two (owner, 2026-12-12): By: VE name CALLSIGN ROOM# SESSION
    copy += '\nBy: ' + [me.name, me.call, el.examRoom.value, el.slot.value].filter(Boolean).join(' ');
    if (ws.meta) ws.meta.score = score + '/' + x.out;
    ws.last = copy; el.last.value = copy; el.copyLast.disabled = false;
    ws.notes = line + (ws.notes ? '\n' + ws.notes : ''); el.notes.value = ws.notes;
    ws.reported = true;
    saveWs(); swRender();
    // Save + Copy sends the line to the session's Telegram chat; the sheets wait for Verify.
    var sendRec = currentRec('Reported'); sendRec.post = true;
    queue(sendRec);
    // The time goes on the applicant: under the one before, never over it (most 3).
    ws.times = (ws.times || []).filter(function (t) { return t.id !== ws.recId; });
    if (ws.times.length < MAX_TIMES) ws.times.push({ id: ws.recId, exam: exam(), secs: Math.round(swElapsed()), score: score, out: x.out });
    if (ws.meta) ws.meta.times = ws.times.slice();
    bookings.forEach(function (b) { if (ws.bookingId && b.id === ws.bookingId) { b.times = ws.times.slice(); b.score = score + '/' + x.out; } });
    saveWs(); renderTimes(); renderSchedule(); renderInfo(); renderMyRoom();
    logEvent('send-result', 'Sent result', copy);
    return copy;
  }
  /*
   * The official result (owner, 2026-12-15; kept 2026-12-21): only the VE whose session function includes TIME,
   * in the applicant's room, sends it. Anyone else's SEND goes to the applicant's Exam Notes and is not posted
   * to the session chat. The server decides (officialTimer_); this says the same before the VE sends, since
   * VEs pressed SEND, saw "Sent", and the result never reached the chat (32 results from Dec 15 to 21).
   */
  function officialWhy() {
    // What the server holds is what was checked in or updated, not what is on screen now.
    var fs = funcList(ws.inFunc != null ? ws.inFunc : myPick.get()), rm = ws.inRoom || el.myRoom.value, mine = /^RM\d{1,2}$/.test(rm || '') ? 'R' + rm.slice(2) : '';
    var b = ws.bookingId ? bookings.filter(function (x) { return x.id === ws.bookingId; })[0] : null;
    var theirs = b && b.where && b.where.room ? b.where.room : '';
    if (!checkedIn()) return { why: 'you are not checked in to ' + el.slot.value + ' on this date', fix: 'Check in to this session with My session function set to TIME, then send.' };
    if (fs.indexOf('TIME') < 0) return { why: 'your session function is not TIME', fix: 'To send the official result, set My session function to TIME and select Update, or ask the TIME VE in the applicant\'s room to send it.' };
    if (!theirs) return { why: 'the applicant has not been moved to a room', fix: 'Ask the Setup VE to MOVE the applicant into your room, then send.' };
    if (theirs !== mine) return { why: 'the applicant is in ' + theirs + ' and you are in ' + (mine || 'no room'), fix: 'Ask the TIME VE in ' + theirs + ' to send it, or have the applicant moved to your room.' };
    return null;
  }
  function confirmOfficial(go) {
    if (!resultCheck()) return;   // a missing score, time or SQ is said first
    var why = officialWhy();
    if (!why) { go(); return; }
    ask('This Result Goes to Exam Notes',
      '<p>The official result comes only from the VE whose session function includes TIME, in the applicant\'s room. Here, ' + esc(why.why) + '.</p>' +
      '<p>If you send it, the time and score are saved in the applicant\'s Exam Notes. They are not the official record and are not posted to the session chat.</p>' +
      '<p>' + esc(why.fix) + '</p>',
      'Send to Exam Notes').then(function (ok) { if (ok) go(); });
  }
  if ($('dash-send')) $('dash-send').addEventListener('click', function () {
    confirmOfficial(function () {
      var wasSent = ws.reported, copy = sendResult();
      if (copy) say(el.status, (wasSent ? 'Correction sent' : 'Sent') + ': the time is on the applicant. ' + el.applicant.value.trim() + ' stays loaded.', 'ok');
    });
  });
  $('dash-save').addEventListener('click', function () {
    var save = function () {
      var copy = ws.reported && ws.last ? ws.last : sendResult();
      if (!copy) return;
      logEvent('copy-result', 'Copied result', copy);
      copyText(copy).then(function () { say(el.status, 'Saved and copied.', 'ok'); })
        .catch(function () { say(el.status, 'Saved. Copy the result below by hand.', ''); });
    };
    if (ws.reported && ws.last) save(); else confirmOfficial(save);   // copying a result already sent asks nothing
  });
  // Clear Applicant (owner, 2026-12-19; was "New Applicant"). Set here too, so the page from before the rename reads the same.
  $('dash-new').textContent = 'Clear Applicant';
  $('dash-new').addEventListener('click', function () {
    if (ws.recId && !ws.reported && examStarted()) {
      ask('Clear this applicant?', '<p>This applicant has not been reported yet. Their row stays on the Team Lead\'s board as in progress.</p>', 'Clear Applicant')
        .then(function (ok) { if (ok) newApplicant(); });
      return;
    }
    newApplicant();
  });
  function newApplicant() {
    // Loaded but never started: take the in-progress row off the Board instead of leaving it behind.
    if (ws.recId && !ws.reported && !examStarted()) queue({ id: ws.recId, drop: true });
    if (el.applicant.value.trim()) logEvent('new-applicant', 'Cleared for next applicant', el.applicant.value.trim());
    ws.applicant = ''; ws.score = null; ws.recId = null; ws.started = null; ws.reported = false;
    ws.bookingId = ''; ws.scheduled = ''; ws.times = []; ws.startAuth = null; ws.recSent = false;
    setSq('');
    ws.age = null; el.age.value = '';
    ws.meta = null; ws.examSign = null;
    renderMeta(); loadObs();
    ws.sw = { acc: 0, since: null }; ws.timeTyped = false;
    el.applicant.value = ''; el.score.value = '';
    // Nothing of the cleared applicant stays (owner, 2026-12-19): the exam goes back to KT, and the
    // "Loaded for review: not started" note beside the stopwatch goes with them (syncExam redraws it).
    qsa('input[name="dash-exam"]').forEach(function (r) { r.checked = r.value === 'KT'; });
    syncExam();
    saveWs(); swRender(); say(el.status, ''); say(el.sync, 'Reports to the Team Lead');
    followClock(true);
    el.applicant.focus();
  }
  el.copyLast.addEventListener('click', function () {
    logEvent('copy-result', 'Copied result', el.last.value);
    copyText(el.last.value).then(function () { say(el.status, 'Copied.', 'ok'); })
      .catch(function () { el.last.select(); say(el.status, 'Select the text and copy it by hand.', 'error'); });
  });
  $('dash-export').addEventListener('click', function () {
    download('PARC-exam-log-' + el.date.value + '.txt', el.notes.value || '(no exams saved)');
  });
  $('dash-clear-notes').addEventListener('click', function () {
    var clear = function () { ws.notes = ''; el.notes.value = ''; saveWs(); };
    if (!el.notes.value) return;
    ask('Clear My Exam Log?', '<p>Clear every saved exam from the log in this browser? Export it first if it is needed.</p>', 'Clear Log')
      .then(function (ok) { if (ok) clear(); });
  });


  /* ===================================================== my session strip */
  var work = $('dash-workspace');
  function myExamFunc() { return examPick.get() || myPick.get() || ''; }
  function examKey() { return ws.bookingId || ws.recId || ''; }
  function setToggle(btn, on) { btn.setAttribute('aria-pressed', String(!!on)); }
  $('vp-layout').value = ws.layout || '';

  function checkIn(quiet, clicked) {
    var st = $('vp-checkin-status'), wasIn = checkedIn();
    var f = myPick.get();
    if (!f) {
      if (!quiet) {
        say(st, myPick.multi() ? 'Tick the functions you are doing.' : 'Choose your function first.', 'error');
        (myPick.multi() ? $('vp-my-multi').querySelector('input') : el.myFunc).focus();
      }
      return Promise.reject(new Error('Choose your function first.'));
    }
    say(st, 'Checking in…');
    return call('session.checkin', { date: el.date.value, slot: el.slot.value, room: el.myRoom.value, func: f }).then(function () {
      ws.checkedIn = el.date.value + '|' + el.slot.value; ws.inRoom = el.myRoom.value; ws.inFunc = f; ws.checkedInAs = me ? me.call : '';
      if (!wasIn || !ws.checkinAt) { ws.checkinAt = new Date().toISOString(); ws.lockAt = Date.now() + sessStart(); }
      else if (clicked) sessAdd('Update');
      saveWs(); renderReady(); sessRender();
      if (!wasIn) loadSchedule();   // the room's PINs and VEs come with the next list
      say(st, '✓ ' + el.slot.value + ' · ' + el.myRoom.value + ' · ' + f, 'ok');
      $('vp-checkin').textContent = 'Update';
    }).catch(function (err) { say(st, err.message, 'error'); throw err; });
  }
  /*
   * READY, NOT READY and HELP work straight away (owner, 2026-12-15): if you are not checked in to the
   * room chosen in My room yet, pressing one checks you in first, then turns it on or off.
   */
  function ensureIn() {
    if (checkedIn() && (!ws.inRoom || ws.inRoom === el.myRoom.value)) return Promise.resolve();
    return checkIn(false) || Promise.reject(new Error('Check in first.'));
  }
  // Check-in is kept per browser; on a shared computer it counts only for the VE who checked in.
  // A check-in saved before 2026-12-15 has no callsign and still counts.
  function checkedIn() { return ws.checkedIn === el.date.value + '|' + el.slot.value && (!ws.checkedInAs || !me || ws.checkedInAs === me.call); }
  $('vp-checkin').addEventListener('click', function () {
    if (checkedIn()) vetaskToday('update');   // Update brings the date to today
    var p1 = checkIn(false, true); if (p1) p1.catch(function () {});
  });

  /* ------------------------------------------------------------------
   * The VE's session clock (owner, 2026-12-13): check-in time and a countdown to when the
   * portal locks. Check In starts 2 hours; Update and Load each add 2 hours (at most 6 hours
   * ahead, the most a sign-in lasts on the server). The countdown and the stopwatch go by the
   * clock, so they keep running while the portal is in the background. At zero the portal
   * locks; the stopwatch and alarms keep going underneath.
   * ------------------------------------------------------------------ */
  var SESS_ADD = 2 * 3600000, SESS_CAP = 6 * 3600000, sessLocked = false;
  /* Never time out sooner than this after Check In (owner, 2026-12-16): Overlord 48 h, Super Admin
     36 h, Admin 24 h, Team Lead 12 h. A VE keeps the 2-hour start and 6-hour ceiling. Goes by the
     real role, not a role being viewed as. The server keeps their sign-in just as long. */
  var ROLE_LOCK_H = { 'Overlord': 48, 'Super Admin': 36, 'Admin': 24, 'Team Lead': 12 };
  function roleLockMs() { var r = me && (me.realRole || me.role); var h = me ? ROLE_LOCK_H[ROLE_ALIAS[r] || r] : 0; return h ? h * 3600000 : 0; }
  function sessStart() { return roleLockMs() || SESS_ADD; }
  function sessCap() { return roleLockMs() || SESS_CAP; }
  function sessAdd(why) {
    if (!checkedIn() || veStopped) return;
    var now = Date.now();
    ws.lockAt = Math.min(Math.max(ws.lockAt || now, now) + SESS_ADD, now + sessCap());
    ws.lastSessAdd = now; saveWs(); sessRender();
    logEvent('session-extend', why + ' added 2 hours', 'Locks at ' + new Date(ws.lockAt).toISOString());
  }
  function hms(ms) {
    var t = Math.max(0, Math.ceil(ms / 1000)), h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), sec = t % 60;
    return h + ':' + ('0' + m).slice(-2) + ':' + ('0' + sec).slice(-2);
  }
  function sessRender() {
    var box = $('vp-sess'); if (!box) return;
    box.hidden = !me;
    if (!me) return;
    // Before Check In: say how it starts, so the clock is always there to see.
    if (!(checkedIn() && ws.lockAt)) {
      $('vp-sess-in').textContent = 'Not checked in';
      $('vp-sess-left').textContent = 'Check In starts ' + hms(sessStart());
      box.classList.remove('is-low'); box.classList.add('is-idle');
      return;
    }
    box.classList.remove('is-idle');
    // The role's minimum counts from Check In, also for a check-in made before this rule.
    var rmin = roleLockMs();
    if (rmin && !veStopped && ws.checkinAt && ws.lockAt < new Date(ws.checkinAt).getTime() + rmin) { ws.lockAt = new Date(ws.checkinAt).getTime() + rmin; saveWs(); }
    $('vp-sess-in').textContent = 'Checked in ' + centralClock(ws.checkinAt) + ' CT';
    var left = veStopped ? 0 : ws.lockAt - Date.now();
    $('vp-sess-left').textContent = veStopped ? 'Stopped by Admin' : 'Locks in ' + hms(left);
    box.classList.toggle('is-low', !veStopped && left < 10 * 60000);
    if (!veStopped && left <= 0 && !sessLocked) showLock('time');
  }
  function showLock(why) {
    if (!$('vp-lock')) return;   // the page in service before 2026-12-13 has no lock screen
    sessLocked = true;
    $('vp-lock-h').textContent = why === 'stop' ? 'Portal stopped' : 'Portal locked';
    $('vp-lock-p').textContent = why === 'stop'
      ? 'An Admin (' + (veStopped && (veStopped.byName || veStopped.by)) + ') stopped your portal. Your alarms still sound. It opens again when they restart it.'
      : 'Your time ran out at ' + centralClock(new Date(ws.lockAt).toISOString()) + ' CT. Your stopwatch and alarms kept running.';
    $('vp-lock-go').hidden = why === 'stop';
    $('vp-lock').hidden = false;
    logEvent(why === 'stop' ? 'portal-stopped' : 'portal-locked', why === 'stop' ? 'Portal stopped by Admin' : 'Portal locked (time ran out)', '');
  }
  if ($('vp-lock-go')) $('vp-lock-go').addEventListener('click', function () {
    ws.lockAt = Date.now() + sessStart(); saveWs();
    sessLocked = false; $('vp-lock').hidden = true; sessRender();
    logEvent('session-extend', 'Still here: added 2 hours', '');
  });
  if ($('vp-lock-out')) $('vp-lock-out').addEventListener('click', function () { $('vp-lock').hidden = true; sessLocked = false; signOut(); });

  /* An Admin stopped this VE's portal: pause the stopwatch and lock; alarms keep going. */
  var veStopped = null, veStops = {};
  function applyStop(stop) {
    var was = !!veStopped; veStopped = stop;
    if (stop && !was) {
      if (ws.sw && ws.sw.since) { ws.sw.acc = swElapsed(); ws.sw.since = null; saveWs(); swRender(); if (ws.recId) reportProgress(); }
      showLock('stop');
    } else if (!stop && was) {
      sessLocked = false; if ($('vp-lock')) $('vp-lock').hidden = true;
      if (checkedIn()) { ws.lockAt = Date.now() + sessStart(); saveWs(); }
      say($('vp-checkin-status'), 'An Admin restarted your portal.', 'ok');
    }
    sessRender();
  }

  /* A refresh brings the loaded applicant's age and times from everywhere else. */
  function syncLoaded() {
    // EVICT: anyone working with the applicant lets go of them (Setup pane, Exam Details).
    if (suOpen) {
      var sb = bookings.filter(function (x) { return x.id === suOpen.id; })[0];
      if (sb && sb.evictedAt && (!ws.suAt || sb.evictedAt > ws.suAt)) suClose();
    }
    if (!ws.bookingId) return;
    var b = bookings.filter(function (x) { return x.id === ws.bookingId; })[0]; if (!b) return;
    if (b.evictedAt && b.evictedAt > (ws.loadedAt || '')) {
      var who = el.applicant.value.trim() || b.name;
      newApplicant();
      say(el.status, who + ' was evicted by an Admin. Load them again to continue.', 'error');
      logEvent('evicted', 'Applicant evicted', who);
      return;
    }
    // A Team Lead force-stopped this exam's timer, or marked it Complete / Done: stop here too, keeping the time.
    if (ws.recId && b.recId === ws.recId && ws.sw && ws.sw.since && (b.forced || b.status === 'Done')) {
      ws.sw = { acc: b.forced ? b.forced.secs : Math.round(swElapsed()), since: null };   // seconds
      saveWs(); swRender();
      say(el.status, b.forced ? 'A Team Lead (' + b.forced.by + ') stopped this timer at ' + fmtDur(b.forced.secs) + '. Enter the score and SEND.' :
        'A Team Lead marked ' + el.applicant.value.trim() + ' ' + (b.doneLabel || 'Done') + '. The timer stopped.', 'error');
      logEvent('stopwatch', b.forced ? 'Timer force-stopped by ' + b.forced.by : 'Timer stopped: marked ' + (b.doneLabel || 'Done'), el.applicant.value.trim());
    }
    if (b.age != null && document.activeElement !== el.age && String(el.age.value) !== String(b.age)) {
      el.age.value = b.age; ws.age = b.age; if (ws.meta) ws.meta.age = b.age; saveWs(); renderMeta();
    }
    if (b.times && b.times.length > (ws.times || []).length) { ws.times = b.times.slice(); if (ws.meta) ws.meta.times = ws.times.slice(); saveWs(); renderTimes(); }
  }

  /* ------------------------------------------------------------------
   * My Room (owner, 2026-12-13), for every VE: the session code, the VEs checked in to the same
   * room (function and check-in time), and the applicants in that room with name, age, a large
   * PIN and the notes for VEs in a box under them. It follows every refresh.
   * ------------------------------------------------------------------ */
  function renderMyRoom() {
    try { myRoomFold(); } catch (e) {}
    var box = $('vp-myroom'); if (!box || !me) return;
    var rm = /^RM\d{1,2}$/.test(el.myRoom.value) ? el.myRoom.value : '', rid = rm ? 'R' + rm.slice(2) : '';
    $('vp-myroom-code').textContent = el.slot.value || '';
    // Room on its own; the session code goes with the session name (owner, 2026-12-13).
    $('vp-myroom-rm').textContent = rm || '';
    $('vp-myroom-sname').textContent = SESSION_NAME[el.slot.value] || '';
    if (!rooms || !bookings) return;   // start-up: the lists come with the first refresh
    var r = rooms.filter(function (x) { return x.room === rid; })[0];
    var occ = roomOccupants(), people = occ[rid] || [];
    var stTxt = !r ? '' : r.notReady ? 'NOT READY: ' + (r.notReadyWhy || '') : roomReady(r, people) ? 'READY' : r.task || (r.on || people.length ? '' : 'Closed');   // "Off" read as unclear: a room with no task is closed (2026-12-17)
    var stEl = $('vp-myroom-state');
    stEl.textContent = stTxt; stEl.className = 'vp-myroom__state' + (r && r.notReady ? ' is-notready' : r && roomReady(r, people) ? ' is-ready' : '');
    if (!rm || !checkedIn()) {
      $('vp-myroom-body').innerHTML = '<p class="vp-empty">Choose My room and select Check In to see your room here.</p>';
      return;
    }
    var ves = (sessionVes[el.date.value + '|' + el.slot.value] || []).filter(function (v) { return v.room === rm; });
    if (!ves.some(function (v) { return v.call === me.call; })) ves.unshift({ call: me.call, name: me.name, room: rm, func: myPick.get(), checkin: ws.checkinAt });
    var vesHtml = '<table class="vp-myroom__ves"><thead><tr><th>VE</th><th>VE Task Function</th><th>Checked in</th></tr></thead><tbody>' +
      ves.map(function (v) {
        return '<tr' + (v.call === me.call ? ' class="is-me"' : '') + '><td><span class="mono">' + esc(v.call) + '</span> ' + esc(v.name || '') + '</td><td>' + funcTag(v.func) + '</td>' +
          '<td class="mono">' + (v.checkin ? esc(centralClock(v.checkin)) + ' CT' : '—') + '</td></tr>';
      }).join('') + '</tbody></table>';
    var appHtml = people.length ? people.map(function (b) {
      var su = suLatest(b), d = su ? su.data : {}, nm = suName(d) || b.name;
      var notes = [d.notes, d.trouble ? '[' + d.trouble + '] ' + (d.troubleNote || '') : ''].filter(function (x) { return x && String(x).trim(); });
      return '<div class="vp-myroom__app">' +
        '<div class="vp-myroom__line"><strong class="vp-myroom__name">' + esc(nm) + '</strong>' +
          '<span>Age ' + ageHtml(b.age != null ? b.age : d.age) + '</span>' +
          '<span class="vp-pin__l">PIN</span> <span class="vp-pin mono">' + esc(b.pin || '—') + '</span>' +
          (b.exams.length ? examBadges(b.exams) : '') + astatusTag(astatusOf(b)) + '</div>' +
        (b.times && b.times.length ? timesHtml(b.times) : '') +
        (notes.length ? '<div class="vp-myroom__notes"><span class="vp-myroom__nh">Notes for VEs</span>' + notes.map(function (n) { return '<p>' + esc(n) + '</p>'; }).join('') + '</div>' : '') +
        '</div>';
    }).join('') : '<p class="vp-empty">No applicant in ' + esc(rm) + ' right now.</p>';
    $('vp-myroom-body').innerHTML = '<div class="vp-myroom__cols"><div><h3>Applicants in ' + esc(rm) + '</h3>' + appHtml + '</div><div><h3>VEs in ' + esc(rm) + '</h3>' + vesHtml + '</div></div>';
  }
  function onMyFunc() {
    try { taskCheck(); } catch (e) {}
    ws.myRoom = el.myRoom.value; ws.myFunc = myPick.multi() ? (myPick.get() || 'MULTI') : myPick.get(); ws.mySign = false;
    if (!ws.recId && !ws.bookingId) { el.examRoom.value = el.myRoom.value; ws.examRoom = el.myRoom.value; }
    saveWs(); applyLayout(); renderInfo(); renderReady();
    if (checkedIn()) { var p0 = checkIn(true); if (p0) p0.catch(function () {}); }
  }
  el.myRoom.addEventListener('change', onMyFunc);
  /*
   * Keep My Session Settings (owner, 2026-12-09): ticked, a sign-in keeps the room, function
   * and screen last used; clear (the default), every sign-in applies the role's defaults
   * (loginDefaults, owner 2026-12-15). Kept per browser, beside Check In.
   */
  $('vp-checkin').parentNode.insertAdjacentHTML('beforeend', '<label class="dash-check vp-keep-session">' +
    '<input type="checkbox" id="vp-keep-session"> Keep my session settings</label>');
  $('vp-keep-session').checked = !!settings.keepSession;
  $('vp-keep-session').addEventListener('change', function (e) {
    settings.keepSession = e.currentTarget.checked; saveSettings(['keepSession']);
    logEvent('keep-session', settings.keepSession ? 'Keeps session settings' : 'Session settings reset at sign-in', '');
  });
  el.myRoom.addEventListener('change', function () { try { renderRooms(); } catch (e) {} });
  if ($('vp-my-func')) $('vp-my-func').addEventListener('change', function () { try { renderRooms(); } catch (e) {} });   // HELP reasons follow the room you are in
  if (checkedIn()) { $('vp-checkin').textContent = 'Update'; say($('vp-checkin-status'), '✓ Checked in', 'ok'); }

  /* The screen follows the VE's function: TIME, READ, or everyone else. */
  /** Only the role screens a user's role reaches are offered; one they cannot use falls back to automatic. */
  /** Admin and up choose any layout and any session with no warnings; their session moves on by itself (owner, 2026-12-21). */
  function adminFree() { return !!me && rank(me.role) >= rank('Admin'); }
  function screenOptions() {
    // Role layouts show to everyone but are greyed out and can't be chosen below their role (owner, 2026-12-17);
    // Admin and up can choose every one of them (owner, 2026-12-21).
    qsa('#vp-layout option[data-min]').forEach(function (o) {
      var ok = !!me && (adminFree() || rank(me.role) >= rank(o.getAttribute('data-min')));
      o.hidden = false; o.disabled = !ok;
      o.title = ok ? '' : o.getAttribute('data-min') + ' and up';
    });
    var cur = $('vp-layout').value;
    if (ROLE_SCREENS[cur] && !(me && (adminFree() || rank(me.role) >= rank(ROLE_SCREENS[cur])))) { $('vp-layout').value = ''; ws.layout = ''; saveWs(); }
  }
  function layoutFor() {
    var o = $('vp-layout').value;
    if (work) work.setAttribute('data-screen', ROLE_SCREENS[o] ? o : '');
    if (ROLE_SCREENS[o]) return 'main';   // Team Lead / Admin / Super Admin / Overlord screens: the Main Room layout for now
    if (o) return o === 'main' ? 'main' : o;
    // An Overlord starts in the Main Room layout (owner, 2026-12-13): rooms, VEs and applicants at a glance.
    if (me && can('layout.main')) return 'main';   // Overlord and Super Admin
    // With several functions, reading wins over timing: the script needs the room.
    var f = funcList(myExamFunc());
    return f.indexOf('READ') >= 0 ? 'read' : f.indexOf('TIME') >= 0 ? 'time' : 'standard';
  }
  function applyLayout() {
    var asetWas = asetOn();
    var l = layoutFor();   // also sets data-screen: the Overlord Layout is the Main Room layout plus ASET
    $('panel-session').setAttribute('data-layout', l);   // My Room is outside the workspace; the Setup layout shrinks it
    var same = work.getAttribute('data-layout') === l;
    if (!same) work.setAttribute('data-layout', l);
    var asetNow = asetOn();
    if (same && asetNow === asetWas) return;
    asetPlaceSetup();
    if (asetNow !== asetWas && me) { try { loadSchedule(); } catch (e) {} }   // ASET reaches into tomorrow
    arrange(); jumpPending = true; renderSchedule(); renderInfo(); suShow();
  }
  $('vp-layout').addEventListener('change', function () { ws.layout = $('vp-layout').value; saveWs(); applyLayout(); });
  /*
   * Sign-in defaults (owner, 2026-12-15): today's date, the session running now, RM0, and per role:
   *   Overlord     ADMN  Overlord screen      Super Admin  ADMN  Super Admin screen
   *   Admin        VELP  Admin screen         Team Lead    VELP  Standard layout
   *   VE           VELP  Standard layout
   * Applied at every sign-in, and on the first visit of a new day. Someone already checked in to
   * today's current session keeps the room and function they checked in with.
   */
  var LOGIN_DEFAULTS = { 'Overlord': ['ADMN', 'ol'], 'Super Admin': ['ADMN', 'sa'], 'Admin': ['VELP', 'ad'], 'Team Lead': ['VELP', 'standard'], 'VE': ['VELP', 'standard'] };
  function loginDefaults() {
    if (!me) return;
    var d = LOGIN_DEFAULTS[ROLE_ALIAS[me.role] || me.role] || LOGIN_DEFAULTS.VE, now = new Date(nowMs()), today = centralDate(now);
    if (el.date.value !== today) { el.date.value = today; el.date.dispatchEvent(new Event('change')); }
    var s = sessionFor(now);
    if (el.slot.value !== s && el.slot.querySelector('option[value="' + s + '"]')) { el.slot.value = s; el.slot.dispatchEvent(new Event('change')); }
    // Keep my session settings (owner, 2026-12-09), when ticked, keeps the room, function and screen.
    var keep = !!settings.keepSession;
    if (!checkedIn() && !keep) {
      if (el.myRoom.querySelector('option[value="RM0"]')) el.myRoom.value = 'RM0';
      myPick.set(d[0]);
      onMyFunc();
    }
    if (!keep) { $('vp-layout').value = d[1]; ws.layout = d[1]; }
    ws.defaultsDay = today; saveWs();
    screenOptions(); applyLayout();
    try { renderRooms(); } catch (e) {}
    try { renderMyRoom(); } catch (e) {}
  }

  /*
   * Function and room for this one exam. loaded = true when this VE loads the
   * applicant: the server adds the time, so the exam's manifest keeps every VE
   * who ever had the applicant loaded.
   */
  function assignMe(loaded) {
    if (!examKey()) return;
    call('exam.assign', { key: examKey(), bookingId: ws.bookingId || '', applicant: el.applicant.value.trim(),
      date: el.date.value, slot: el.slot.value, func: myExamFunc(), room: el.examRoom.value, loaded: loaded === true }).catch(function () {});
  }
  function onExamFunc() {
    ws.examFunc = examPick.multi() ? (examPick.get() || 'MULTI') : examPick.get(); ws.examSign = null; ws.examRoom = el.examRoom.value; saveWs();
    applyLayout(); assignMe(); renderInfo();
    if (ws.recId) reportProgress();
  }
  el.examRoom.addEventListener('change', onExamFunc);

  /* ============================================ the applicant being examined */
  function renderMeta() {
    var m = ws.meta || {}, bits = [];
    // The PIN, large (owner, 2026-12-13).
    if ($('vp-now-pin')) {
      $('vp-now-pin').innerHTML = m.pin ? '<span class="vp-pin__l">PIN</span> <span class="vp-pin mono">' + esc(m.pin) + '</span>' : '';
      $('vp-now-pin').hidden = !m.pin;
    }
    try { authRender(); } catch (e) {}
    renderTimes();
    if (isYouth(el.age.value || m.age)) bits.push('<span class="vp-youth">YOUTH · ' + esc(el.age.value || m.age) + '</span>');
    if (m.callsign) bits.push('<strong class="mono">' + esc(m.callsign) + '</strong>');
    if (m.city || m.state) bits.push(esc([m.city, m.state].filter(Boolean).join(', ')));
    if (m.start) bits.push('Booked ' + esc(centralClock(m.start)) + ' CT');
    el.meta.innerHTML = bits.join(' <span aria-hidden="true">·</span> ');
    renderInfo();
  }
  /* A drawing error in one pane must never stop the rest of the portal from starting (2026-12-15:
     an error here hid Session Applicants and the Room Bar for a browser with an applicant loaded). */
  function renderInfo() { try { renderInfo0(); } catch (e) { if (window.console) console.error('renderInfo', e); } }
  function renderInfo0() {
    renderCur(); renderPostTo();
    // Reader layout: the facts move up to the Current Applicant strip; this panel keeps the Exam Notes.
    var readL = work && work.getAttribute('data-layout') === 'read';
    $('vp-info-h').textContent = readL ? 'Exam Notes' : 'Applicant';
    if (readL) $('vp-obs').open = true;
    var body = $('vp-info-body'), m = ws.meta || {}, name = el.applicant.value.trim();
    $('vp-info-full').hidden = !(me && rank(me.role) >= 2 && name);
    $('vp-info-session').textContent = sessionLabel(resultSlot()) + ' · ' + el.examRoom.value;
    if (!name) {
      body.innerHTML = '<p class="vp-empty">No applicant loaded. Select <strong>Load</strong> in Session Applicants, or type a walk-in\'s name in Exam Details.</p>';
      return;
    }
    var age = el.age.value || m.age, sq = sqValue();
    var rows = [
      ['Callsign', m.callsign ? '<span class="mono">' + esc(m.callsign) + '</span>' : 'None'],
      ['Location', esc([m.city, m.state].filter(Boolean).join(', ') || '—')],
      ['Exam', examBadges([exam()]) + ' ' + esc(EXAMS[exam()].name) + (m.exams && m.exams.length > 1 ? ' <span class="dash-tag">booked ' + esc(m.exams.join(', ')) + '</span>' : '')],
      ['Booked', m.start ? esc(centralClock(m.start)) + ' CT' : 'Walk-in'],
      ['FRN · PIN', '<span class="mono">' + esc(m.frn || '—') + ' · ' + esc(m.pin || '—') + '</span>'],
      ['SQ', sq ? esc(sqText(sq)) : '<span class="vp-sqtag is-needed">SQ Needed</span>'],
      ['Age', ageHtml(age)]
    ];
    if (m.times && m.times.length) rows.push(['Exam times', timesHtml(m.times)]);
    // The session record: every load reason, start, override, force stop and completion (owner, 2026-12-15).
    var lb = ws.bookingId && (bookings || []).filter(function (x) { return x.id === ws.bookingId; })[0];   // bookings is not there yet at start-up
    var log = (lb && lb.examLog) || [];
    if (log.length) rows.push(['Exam record', '<ol class="vp-elog">' + log.slice(-8).map(function (x) {
      var lab = { 'load-review': 'Loaded for review', 'start': 'Start ' + x.exam, 'start-courtesy': 'Start ' + x.exam + ' (courtesy)', 'override': 'OVERRIDE: start ' + x.exam,
        'complete': 'Marked ' + x.reason, 'force-stop': 'Force Stop Timer', 'evict': 'EVICTED', 'disposition': 'Disposition: ' + x.reason }[x.action] || x.action;
      return '<li class="vp-elog__' + esc(x.action) + '"><span class="mono">' + esc(centralClock(x.at)) + '</span> <strong>' + esc(lab) + '</strong> · ' + esc(x.by) + (x.role ? ' (' + esc(x.role) + ')' : '') +
        (x.verbal ? ' · applicant said ready' : '') + (x.explain ? '<span class="vp-elog__why">' + esc(x.explain) + '</span>' : '') +
        (x.prev ? '<span class="vp-elog__prev">' + esc(prevText(x.prev)) + '</span>' : '') + '</li>';
    }).join('') + '</ol>']);
    if (m.astatus) rows.push(['Status', astatusTag(m.astatus)]);
    if (m.score) rows.push(['Score', '<strong class="mono vp-score-done">' + esc(m.score) + '</strong>']);
    body.innerHTML = '<p class="vp-info__name">' + esc(name) + (isYouth(age) ? ' <span class="vp-youth">YOUTH · ' + esc(age) + '</span>' : '') + '</p>' +
      (m.bookedAs ? '<p class="vp-su-old">booked as ' + esc(m.bookedAs) + '</p>' : '') + suAlert(m.setup) +
      '<dl class="vp-facts">' + rows.map(function (r) { return '<dt>' + r[0] + '</dt><dd>' + r[1] + '</dd>'; }).join('') + '</dl>';
  }
  /**
   * Current Applicant: the same facts as the Applicant panel on one full-width
   * strip, for the Reader layout. Name, PIN, Exam and SQ lead; the rest is small.
   */
  /** The Team Lead's setup, for the room that takes the applicant: chips, then the note in full. */
  function suAlert(su) {
    if (!su) return '';
    var d = su.data || {};
    return '<div class="vp-su-alert"><p>' + suChips(su) + ' <span class="vp-su-by">SET by ' + esc(su.byName || su.by) + ' ' + esc(su.by) +
      ' · ' + esc(centralClock(su.at)) + ' CT</span></p>' +
      (d.trouble ? '<p class="vp-su-alert__trouble">⚑ ' + esc(d.trouble) + ' · ' + esc(TROUBLE[d.trouble]) + (d.troubleNote ? ': ' + esc(d.troubleNote) : '') + '</p>' : '') +
      (d.notes ? '<p class="vp-su-alert__note">' + esc(d.notes) + '</p>' : '') + '</div>';
  }
  function renderCur() {
    var main = $('vp-cur-main'), sub = $('vp-cur-sub'); if (!main) return;
    var m = ws.meta || {}, name = el.applicant.value.trim();
    if (!name) {
      main.innerHTML = '<span class="vp-cur__empty">No applicant loaded.</span> <span class="vp-cur__hint">Load one from Session Applicants below.</span>';
      sub.innerHTML = '';
      return;
    }
    var age = el.age.value || m.age, sq = sqValue(), x = exam();
    var cell = function (label, value, cls) {
      return '<span class="vp-cur__cell' + (cls ? ' ' + cls : '') + '"><span class="vp-cur__label">' + label + '</span><span class="vp-cur__value">' + value + '</span></span>';
    };
    main.innerHTML =
      '<span class="vp-cur__name">' + esc(name) + '</span>' +
      cell('PIN', '<span class="mono">' + esc(m.pin || '—') + '</span>', 'vp-cur__pin') +
      cell('Exam', examBadges([x]) + ' <span class="vp-cur__examname">' + esc(EXAMS[x].name) + '</span>', 'vp-cur__exam') +
      cell('SQ', sq ? esc(sqText(sq)) : '<span class="vp-sqtag is-needed">SQ Needed</span>', 'vp-cur__sq') +
      (m.astatus ? cell('Status', astatusTag(m.astatus), 'vp-cur__st') : '');
    var bits = [];
    if (isYouth(age)) bits.push('<span class="vp-youth">YOUTH · ' + esc(age) + '</span>');
    bits.push(m.callsign ? 'Call <span class="mono">' + esc(m.callsign) + '</span>' : 'No callsign');
    if (m.city || m.state) bits.push(esc([m.city, m.state].filter(Boolean).join(', ')));
    bits.push('FRN <span class="mono">' + esc(m.frn || '—') + '</span>');
    bits.push(m.start ? 'Booked ' + esc(centralClock(m.start)) + ' CT' : 'Walk-in');
    if (m.exams && m.exams.length > 1) bits.push('Booked ' + esc(m.exams.join(', ')));
    bits.push('Age <span class="mono">' + esc(ageOut(age)) + '</span>');
    bits.push(esc(sessionLabel(m.start ? sessionFor(new Date(m.start)) : el.slot.value)) + ' · ' + esc(el.examRoom.value));
    if (m.setup) bits.push(suChips(m.setup) + (m.setup.data.notes ? ' <span class="vp-su-alert__note">' + esc(m.setup.data.notes) + '</span>' : ''));
    sub.innerHTML = bits.join('<span class="vp-cur__sep" aria-hidden="true">·</span>');
  }
  el.age.addEventListener('input', renderMeta);
  el.applicant.addEventListener('input', renderInfo);
  el.sq.addEventListener('change', renderInfo);
  el.sqOther.addEventListener('input', renderInfo);
  qsa('input[name="dash-exam"]').forEach(function (r) { r.addEventListener('change', renderInfo); });

  /* ------------------------------------------------------------ exam notes */
  function obsHtml(list) {
    return list.length ? list.map(function (o) {
      return '<li><span class="vp-obs__by">' + esc(o.call) + ' · ' + esc(o.name || '') + ' · ' + esc(utcStamp(new Date(o.at))) + '</span>' + esc(o.text) + '</li>';
    }).join('') : '<li class="vp-empty">No exam notes yet.</li>';
  }
  function loadObs() {
    var key = examKey(), list = $('vp-obs-list');
    if (!key) { list.innerHTML = ''; $('vp-obs-count').textContent = ''; return; }
    call('obs.list', { key: key }).then(function (res) {
      if (key !== examKey()) return;
      list.innerHTML = obsHtml(res.notes || []);
      $('vp-obs-count').textContent = (res.notes || []).length || '';
    }).catch(function () {});
  }
  $('vp-obs-add').addEventListener('click', function () {
    var t = $('vp-obs-text').value.trim(), sync = $('vp-obs-sync');
    if (!t) { $('vp-obs-text').focus(); return; }
    if (!el.applicant.value.trim()) { say(sync, 'Load or enter the applicant first.', 'error'); return; }
    if (!examKey()) { ws.recId = uid(); saveWs(); }
    say(sync, 'Saving…');
    call('obs.add', { key: examKey(), bookingId: ws.bookingId || '', applicant: el.applicant.value.trim(), date: el.date.value, slot: el.slot.value, text: t })
      .then(function () { $('vp-obs-text').value = ''; say(sync, '✓ Saved to the exam record', 'ok'); loadObs(); })
      .catch(function (err) { say(sync, err.message, 'error'); });
  });

  /* Exam Notes stay open after the exam closes (owner, 2026-12-09): any VE can read and add
     them from the Notes button on Session Applicants, before, during or after the exam. */
  function notesBtn(b) {
    if (!b || !b.id || b.replacement && !b.exams.length) return '';
    var n = +b.notes || 0;
    return '<button type="button" class="btn vp-notes-btn" data-notes="' + esc(b.id) + '" aria-label="Exam Notes for ' + esc(b.name) + (n ? ', ' + n + ' saved' : '') + '">' +
      'Notes' + (n ? ' <span class="vp-count vp-count--quiet">' + n + '</span>' : '') + '</button>';
  }
  var notesFor = null;
  function openNotes(b) {
    if (!b) return;
    notesFor = b;
    $('vp-notes-h').textContent = 'Exam Notes: ' + b.name;
    $('vp-notes-sub').textContent = [dayLabel(b.date, true), b.session ? sessionLabel(b.session) : '', (b.exams || []).join(', ')].filter(Boolean).join(' · ');
    $('vp-notes-text').value = '';
    say($('vp-notes-status'), '');
    $('vp-notes-list').innerHTML = '<li class="vp-empty">Loading…</li>';
    $('vp-notes').showModal();
    loadNotesFor(b);
  }
  function loadNotesFor(b) {
    return call('obs.list', { key: b.id }).then(function (res) {
      if (notesFor !== b) return;
      var list = res.notes || [];
      $('vp-notes-list').innerHTML = obsHtml(list);
      if (b.notes !== list.length) { b.notes = list.length; renderSchedule(); }
    }).catch(function (err) { say($('vp-notes-status'), err.message, 'error'); });
  }
  /** Saves one note on an exam; the same record the workspace's Exam Notes use. */
  function addNote(key, bookingId, applicant, date, slot, box, status) {
    var t = box.value.trim();
    if (!t) { box.focus(); return Promise.resolve(false); }
    say(status, 'Saving…');
    return call('obs.add', { key: key, bookingId: bookingId || '', applicant: applicant, date: date, slot: slot, text: t })
      .then(function () { box.value = ''; say(status, '✓ Saved to the exam record', 'ok'); return true; })
      .catch(function (err) { say(status, err.message, 'error'); return false; });
  }
  $('vp-notes-add').addEventListener('click', function () {
    var b = notesFor; if (!b) return;
    addNote(b.id, b.id, b.name, b.date, b.session, $('vp-notes-text'), $('vp-notes-status')).then(function (ok) {
      if (!ok) return;
      loadNotesFor(b);
      if (examKey() === b.id) loadObs();
    });
  });
  $('vp-notes-close').addEventListener('click', function () { $('vp-notes').close(); notesFor = null; });
  $('vp-crew-note-add').addEventListener('click', function () {
    var r = crewRow; if (!r) return;
    addNote(crewKey(r), r.bookingId, r.applicant, r.date || $('vp-board-date').value, r.slot, $('vp-crew-note'), $('vp-crew-status')).then(function (ok) {
      if (ok) call('obs.list', { key: crewKey(r) }).then(function (res) { $('vp-crew-obs').innerHTML = obsHtml(res.notes || []); }).catch(function () {});
    });
  });

  /* ======================================== session applicants: day or week */
  var bookings = [], weekOpen = false, jumpPending = true;
  var schedWrap = document.querySelector('.vp-roster-wrap');
  function addDays(ymd, n) {
    var d = new Date(ymd + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  }
  /** Sunday to Saturday around a day. */
  function weekOf(ymd) {
    var dow = new Date(ymd + 'T12:00:00Z').getUTCDay();
    return [addDays(ymd, -dow), addDays(ymd, 6 - dow)];
  }
  function dayLabel(ymd, long) {
    return new Date(ymd + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', weekday: long ? 'long' : 'short', month: 'short', day: 'numeric' });
  }
  function loadSchedule(tries) {
    tries = +tries || 0;   // a click handler may pass an event here
    var sync = $('vp-sched-sync');
    var range = weekOpen ? weekOf(el.date.value) : [el.date.value, el.date.value];
    // The ASET list (Setup layout, Overlord Layout) runs one day into the future (owner, 2026-12-17).
    if (!weekOpen && asetOn()) range = [el.date.value, addDays(el.date.value, 1)];
    $('vp-sched-range').textContent = weekOpen
      ? 'Week of ' + dayLabel(range[0]) + ' – ' + dayLabel(range[1]) + '. Scroll through every session.'
      : range[1] !== range[0] ? dayLabel(range[0], true) + ' and ' + dayLabel(range[1], true) + '. Scroll through both days.'
      : dayLabel(el.date.value, true) + '. Scroll through every session today.';
    var asked = Date.now();
    return scheduleCall({ from: range[0], to: range[1], slot: el.slot.value, roomsDate: el.date.value, canWait: 1, tries: tries }).then(function (res) {
      // The server builds one answer per change for every screen (2026-12-19). While another screen's
      // request is building it, this one is told busy: ask again in 1.2 to 2.4 seconds. The server builds
      // a screen its own copy only after 15 tries (the first version, 0.7 s and 5 tries, sent too many).
      if (res && res.busy) {
        return new Promise(function (ok) { setTimeout(ok, 1200 + Math.floor(Math.random() * 1200)); }).then(function () { return loadSchedule(tries + 1); });
      }
      // A refresh that left before someone changed a room brings old rooms back; keep the change
      // (owner, 2026-12-12: rooms "kept changing back" while practicing).
      var stale = asked < roomsDirtyAt || roomsPending > 0;
      if (stale) {
        // A refresh that left before a room change or MOVE came back after it: it would show the applicant
        // where they were (and drop them from the tracker for a moment). Keep what is on screen and ask again.
        clearTimeout(loadSchedule.again); loadSchedule.again = setTimeout(loadSchedule, 800);
        return;
      }
      bookings = res.bookings || [];
      bookings.forEach(function (b) { b.session = slotCode(b.session); });
      sessionVes = res.sessionVes || sessionVes;
      if (res.stops) veStops = res.stops;
      applyStop(res.stopped || null);
      syncLoaded();
      // What Setup showed before this refresh: the check below compares against it (2026-12-19). It used to
      // compare the booking with itself after the line here had already replaced it, so it never saw a change,
      // and every refresh rewrote the Setup status line, wiping "Moved …" and error messages within a second.
      var suPrevSig = suOpen ? suSig(suOpen) : '';
      if (suOpen) { var so = bookings.filter(function (x) { return x.id === suOpen.id; })[0]; if (so) { suOpen = so; if (typeof suLockRender === 'function') suLockRender(so); } }
      if (res.rooms && !stale) { rooms = res.rooms; roomsFor = el.date.value + '|' + el.slot.value; try { fxCheck(); } catch (e) {} }
      // A Team Lead or Admin may enter the SQ after the VE loaded the applicant.
      if (ws.bookingId && !sqValue()) {
        var mineB = bookings.filter(function (b) { return b.id === ws.bookingId; })[0];
        if (mineB && mineB.sq) { setSq(mineB.sq, mineB.sqBy || 'the booking sheet'); saveWs(); renderInfo(); }
      }
      // A Team Lead's SET reaches the VE who has the applicant loaded.
      if (ws.bookingId && ws.meta) {
        var lb = bookings.filter(function (b) { return b.id === ws.bookingId; })[0], ls = suLatest(lb);
        if (ls && (!ws.meta.setup || ws.meta.setup.at !== ls.at)) { ws.meta.setup = ls; saveWs(); renderInfo(); }
      }
      if (suOpen) {
        var nb = bookings.filter(function (b) { return b.id === suOpen.id; })[0];
        if (nb) {
          var newer = suSig(nb) !== suPrevSig;
          suOpen = nb;
          if (newer) { if (!suDirty) suFill(nb); else suHistory(nb); }   // someone else SET it; keep what this Team Lead is typing
          suWas();
        }
      }
      suShow();
      renderSchedule();
      tkRender();
      renderRooms();
      say(sync, 'Updated ' + new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }), 'ok');
    }).catch(function (err) { say(sync, err.message, 'error'); });
  }
  /** soon: within 45 minutes; due: at or past the time and no VE has loaded them in the portal. */
  function timeState(b) {
    if (b.status !== 'Waiting' || b.date !== centralDate()) return '';   // only today's waiting applicants count down
    var diff = new Date(b.start).getTime() - Date.now();
    return diff <= 0 ? 'due' : diff <= 45 * 60000 ? 'soon' : '';
  }
  function renderSchedule() {
    try { ageDelRender(); } catch (e) {}
    try { asetRender(); } catch (e) { if (window.console) console.error('asetRender', e); }
    var hide = $('vp-sched-hide').checked, body = $('vp-sched-list');
    var cur = el.date.value + '|' + el.slot.value;
    var rows = bookings.filter(function (b) { return !(hide && finished(b)); });
    // Time order, with a new heading wherever the session changes, as before 2026-12-21. (The 2026-12-21
    // grouping put every row of a session together at its earliest time: on 2026-12-22 a 2:30 PM Special
    // was listed with the 9:30 AM Specials, right after GM.) A pulled-in applicant (2026-12-21) sorts with
    // the session it was pulled into: beside that session's latest booking at or before the pull, else its
    // first booking, else at the time of the pull, so it never starts a heading of its own.
    var tOf = function (s) { var t = Date.parse(s); return isNaN(t) ? 0 : t; };
    var own = {};
    rows.forEach(function (b) { if (!b.pulled) (own[b.date + '|' + b.session] = own[b.date + '|' + b.session] || []).push(tOf(b.start)); });
    rows = rows.map(function (b) {   // each row with its sort time (a rescheduled row can share its booking's id)
      if (!b.pulled) return { b: b, w: tOf(b.start) };
      var l = (own[b.date + '|' + b.session] || []).slice().sort(function (x, y) { return x - y; }), at = tOf(b.pulled.at) || Date.now(), pick = null;
      l.forEach(function (t) { if (t <= at) pick = t; });
      return { b: b, w: pick !== null ? pick : l.length ? l[0] : at };
    }).sort(function (x, y) {
      var a = x.b, c = y.b, ka = a.date + '|' + a.session, kc = c.date + '|' + c.session;
      return x.w !== y.w ? x.w - y.w : (a.pulled ? 1 : 0) - (c.pulled ? 1 : 0) || (ka < kc ? -1 : ka > kc ? 1 : 0) || tOf(a.start) - tOf(c.start);
    }).map(function (x) { return x.b; });
    var keepScroll = schedWrap.scrollTop;
    if (!rows.length) {
      body.innerHTML = '<tr><td colspan="7"><p class="vp-empty">' + (bookings.length ? 'Every applicant here is finished.' : 'No applicants booked ' + (weekOpen ? 'this week' : 'for ' + esc(dayLabel(el.date.value, true))) + '.') + '</p></td></tr>';
      return;
    }
    var counts = {};
    rows.forEach(function (b) { var k = b.date + '|' + b.session; if (b.status !== 'Rescheduled') counts[k] = (counts[k] || 0) + 1; });
    var html = '', group = null, day = null, hasCur = false;
    // A date heading wherever the date changes (owner, 2026-12-23): always in Week View, and in Day View when
    // the list holds another day. With ASET on it runs into tomorrow, and tomorrow's GM read as today's.
    var showDays = weekOpen || rows.some(function (b) { return b.date !== el.date.value; }), tmrw = addDays(centralDate(), 1);
    rows.forEach(function (b) {
      var k = b.date + '|' + b.session;
      if (showDays && b.date !== day) {
        day = b.date;
        html += '<tr class="vp-day"><th colspan="7" scope="rowgroup">' + esc(dayLabel(b.date, true)) + (b.date === centralDate() ? ' · Today' : b.date === tmrw ? ' · Tomorrow' : '') + '</th></tr>';
      }
      if (k !== group) {
        group = k;
        var isCur = b.date + '|' + vSlot(b.session) === el.date.value + '|' + vSlot(el.slot.value); if (isCur) hasCur = true;   // XA… are current with XP
        html += '<tr class="vp-group' + (isCur ? ' is-current-session' : '') + '" data-group="' + esc(k) + '"><th colspan="7" scope="rowgroup">' +
          '<span class="vp-code-tag">' + esc(b.session) + '</span> ' + esc(SESSION_NAME[b.session] || (/^X[A-Z]$/.test(b.session) ? 'Special' : '')) +
          (weekOpen ? '' : '') + ' <span class="vp-group__n">' + (counts[k] || 0) + ' booked</span>' +
          (isCur ? ' <span class="vp-curtag">Current session</span>' : '') +
          ' <button type="button" class="btn vp-manif-btn" data-manifest="' + esc(k) + '" title="VE Manifest for this session">VEs ' + ((sessionVes[vKey(k)] || []).length) + '</button></th></tr>';
      }
      // Rescheduled: one flat grey row, with nothing to load, set or count down.
      if (b.status === 'Rescheduled') {
        html += '<tr class="is-resched">' +
          '<td data-label="Time"><span class="vp-time">' + esc(centralClock(b.start)) + '</span>' + codeTag(b) + '</td>' +
          '<td data-label="Applicant"><span class="vp-name">' + esc(b.name) + '</span>' +
            '<span class="vp-sub">' + [b.callsign ? '<span class="mono">' + esc(b.callsign) + '</span>' : 'No callsign', esc([b.city, b.state].filter(Boolean).join(', '))].filter(Boolean).join(' · ') + '</span></td>' +
          '<td data-label="Exam">' + (b.exams.length ? examBadges(b.exams) : '—') + '</td>' +
          '<td data-label="FRN · PIN" class="mono vp-col-x">—</td>' +
          '<td data-label="SQ · Age" class="vp-col-x">—</td>' +
          '<td data-label="Status" class="vp-col-s">Rescheduled</td>' +
          '<td class="actions"></td></tr>';
        return;
      }
      var mine = ws.bookingId === b.id, ts = timeState(b);
      var su = suLatest(b), suNm = su ? suName(su.data) : '';
      var shownName = suNm || b.name, suAge = b.age != null ? b.age : !b.ageCleared && su && su.data.age ? +su.data.age : null;
      var canSetup = setupOn(), inSetup = canSetup && suOpen && suOpen.id === b.id;
      var isMine = b.status === 'In progress' && mine && ws.recId && b.ve === (me && me.call);
      var live = b.status === 'In progress' && (b.run || isMine)
        ? ' <span class="vp-live" data-mine="' + (isMine ? 1 : 0) + '" data-acc="' + (b.run ? Math.round(b.run.acc || 0) : 0) + '" data-since="' + (b.run && b.run.since ? b.run.since : '') + '">' +
          '<span class="vp-live__dot" aria-hidden="true"></span><span class="vp-live__t mono">' + fmtDur(isMine ? swElapsed() : liveSec(b.run)) + '</span><span class="vp-live__s"></span></span>'
        : '';
      var st = b.status === 'In progress' ? (b.forced ? pill((b.ve === (me && me.call) ? 'You' : b.ve) + ' stopped', 'inactive') : pill(testingLabel(b), 'progress')) + live +
          (b.forced ? ' <span class="vp-forced" title="Force-stopped by ' + esc(b.forced.by) + '">⏹ stopped by ' + esc(b.forced.by) + '</span>' : '')
        : b.status === 'Done' ? pill((b.doneLabel || 'Done') + ' · ' + b.ve, 'verified')
        // A disposition closed the active session without an exam (owner, 2026-12-15).
        : b.status === 'Closed' ? '<span class="vp-dispo" title="' + esc((b.disposition.explain || '') + ' · by ' + b.disposition.by + ' ' + centralClock(b.disposition.at)) + '">Closed · ' + esc(b.disposition.what) + '</span>'
        : b.status === 'Pending' ? pill('Waiting for sign-up', 'pending')
        // No exam yet but a status set in Setup (Done, No Show, Cancelled…): that is the status shown here,
        // not "Waiting" (owner, 2026-12-15).
        : astatusOf(b) && astatusOf(b) !== 'Testing' ? astatusPill(astatusOf(b))
        : (ts === 'due' ? pill('Not started in portal', 'fail')
        : '<span class="dash-tag">' + (b.date < centralDate() ? 'No result' : 'Waiting') + '</span>');
      // A Setup status that says more than the pill (e.g. Done, but SET as No Show) shows under it.
      var asx = astatusOf(b), stLabelHas = b.status === 'Done' ? (b.doneLabel || 'Done') : b.status === 'Closed' ? 'Finished' : asx;
      // TESTING is where they were, not a status, once the exam is over (Done, Closed, force-stopped)
      // (owner, 2026-12-16): it no longer shows under the pill.
      var overNow = b.status === 'Done' || b.status === 'Closed' || finished(b) || !!b.forced;
      var stUnder = asx && asx !== stLabelHas && !(b.status === 'Closed' && asx === 'Finished') && !(overNow && asx === 'Testing') ? astatusTag(asx) : '';
      // Load stays on every booked row, finished or not (owner, 2026-12-09); only a REPLACEMENT placeholder has nothing to load.
      // One Load button, even with several exams (owner, 2026-12-13): the Exam column already lists them.
      // It loads the first booked exam without a time yet; Exam Details can switch the element.
      var doneEx = (b.times || []).map(function (t) { return t.exam; });
      var nextEx = b.exams.filter(function (x) { return doneEx.indexOf(x) < 0; })[0] || b.exams[0] || '';
      var btns = b.status === 'Pending' ? '' :
        '<button type="button" class="btn" data-load="' + esc(b.id) + '"' + (nextEx ? ' data-exam="' + esc(nextEx) + '"' : '') + '>' + (mine ? 'Loaded' : 'Load') + '</button>';
      if (canSetup && b.status !== 'Pending') btns += ' <button type="button" class="btn vp-su-btn' + (inSetup ? ' is-on' : '') + '" data-setup="' + esc(b.id) + '" title="Pre-Load: set ' + esc(shownName) + ' up in the Setup pane">Setup</button>';
      // Pull In / Return sit under the name, so the Actions column is no wider than before (2026-12-21).
      var pTo = pullTo(b), pullLine = '';
      if (pTo) pullLine = '<span class="vp-sub vp-pull-line"><button type="button" class="btn vp-pull-btn" data-pull="' + esc(b.id) + '" title="Pull ' + esc(shownName) + ' into ' + esc(pTo) + ' for today: listed there, counted in its rooms, and the result posts to its chat">Pull Into ' + esc(pTo) + '</button></span>';
      if (b.pulled) pullLine = '<span class="vp-sub vp-pulled">Pulled in from ' + esc(b.pulled.from) + ' by ' + esc(b.pulled.by) + (b.pulled.at ? ' ' + esc(centralClock(b.pulled.at)) : '') +
        (canReturn(b) ? ' <button type="button" class="btn vp-pull-btn" data-unpull="' + esc(b.id) + '" title="Put ' + esc(shownName) + ' back under ' + esc(b.pulled.from) + ', the booked session">Return to ' + esc(b.pulled.from) + '</button>' : '') + '</span>' +
        (pTo ? pullLine : '');
      var where = [su && su.data.city || b.city, [su && su.data.state || b.state, su && su.data.zip || b.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ');
      html += '<tr class="' + (mine ? 'is-current' : '') + (finished(b) ? ' is-done' : '') + (k === cur ? ' in-current' : '') + (inSetup ? ' is-setup' : '') + '">' +
        '<td data-label="Time"><span class="vp-time' + (ts ? ' vp-time--' + ts : '') + '">' + esc(centralClock(b.start)) + '</span>' +
          (finished(b) ? '' : '<span class="vp-tminus mono" data-start="' + new Date(b.start).getTime() + '">' + tMinus(new Date(b.start).getTime()) + '</span>') +
          // The session code under the time (owner, 2026-12-13), with the booking's calendar (2026-12-15).
          codeTag(b) + '</td>' +
        // The name as it was; it still opens the session's VEs when clicked.
        '<td data-label="Applicant"><span class="vp-name vp-name--pick" role="button" tabindex="0" data-manifest="' + esc(k) + '" title="VEs on this applicant">' + esc(shownName) + '</span> ' + (isYouth(suAge) ? '<span class="vp-youth">YOUTH</span>' : '') +
          (b.replacement ? ' <span class="vp-repltag">REPLACEMENT</span>' : '') +
          pullLine +
          (b.status === 'In progress' ? ' <span class="vp-mini-status">' + esc(b.ve === (me && me.call) ? 'you' : b.ve) + '</span>' : '') +
          // Booked on Calendly under another name than ExamTools has (owner, 2026-12-09).
          (b.bookedAs ? '<span class="vp-sub vp-booked">Booked as ' + esc(b.bookedAs) + '</span>' : '') +
          (suNm && normName(suNm) !== normName(b.name) ? '<span class="vp-sub vp-su-old">booked as ' + esc(b.name) + '</span>' : '') +
          '<span class="vp-sub">' + [(su && su.data.callsign || b.callsign) ? '<span class="mono">' + esc((su && su.data.callsign || b.callsign).toUpperCase()) + '</span>' : 'No callsign', esc(where)].filter(Boolean).join(' · ') + '</span>' +
          (su ? '<span class="vp-sub vp-su-line">' + suChips(su, b.status === 'Done') + ' <span class="vp-su-by">SET ' + esc(su.by) + ' ' + esc(centralClock(su.at)) + '</span></span>' : '') + '</td>' +
        '<td data-label="Exam">' + (b.exams.length ? examBadges(b.exams) : '<span class="dash-tag">—</span>') +
          '</td>' +
        '<td data-label="FRN · PIN" class="mono vp-col-x">' + (b.frn === undefined && b.pin === undefined && !b.replacement
          ? '<span class="dash-tag">Shown on Load</span>'
          : '<span class="vp-frn"><span class="vp-idlbl">FRN</span> ' + esc(b.frn || '—') + '</span>' +
            '<span class="vp-pinrow"><span class="vp-idlbl">PIN</span> <span class="vp-pin vp-pin--row">' + esc(b.pin || '—') + '</span></span>') + '</td>' +
        '<td data-label="SQ · Age" class="vp-col-x">' + (b.sq ? esc(sqText(b.sq)) : '<span class="vp-sqtag is-needed">SQ Needed</span>') +
          '<span class="vp-sub">Age ' + ageHtml(suAge) + '</span></td>' +
        // Status, with each exam time listed under it (owner, 2026-12-13).
        '<td data-label="Status" class="vp-col-s" title="' + esc(manifestText(k)) + '">' +
          // Team Lead and up: the status opens Complete / Done / Force Stop Timer (owner, 2026-12-15).
          (can('exam.complete') && b.status !== 'Pending' && b.status !== 'Rescheduled'
            ? '<button type="button" class="vp-stbtn" data-stmenu="' + esc(b.id) + '" aria-haspopup="menu" title="Mark Complete or Done; Force Stop Timer">' + st + ' <span aria-hidden="true">▾</span></button>' : st) +
          (stUnder ? '<span class="vp-stunder">' + stUnder + '</span>' : '') +
          (b.times && b.times.length ? timesHtml(b.times) : b.status === 'Done' && b.score ? '<span class="vp-score-done mono" title="Score">' + esc(b.score) + '</span>' : '') + '</td>' +
        '<td class="actions">' + btns + (btns ? ' ' : '') + notesBtn(b) + '</td></tr>';
    });
    body.innerHTML = html;
    tickLive();
    $('vp-sched-now').disabled = !hasCur;
    if (jumpPending) { jumpPending = false; jumpToCurrent(); }
    else schedWrap.scrollTop = keepScroll;
  }
  /** Scroll the list so the current session's heading sits at the top. */
  function jumpToCurrent() {
    var h = schedWrap.querySelector('.is-current-session');
    var head = schedWrap.querySelector('thead'), hh = head ? head.offsetHeight : 0;
    if (!h) { schedWrap.scrollTop = 0; return; }
    // The date heading stays pinned under the column names, so the session heading goes just below it.
    // On a phone the rows are stacked and the date heading scrolls with them.
    var dayRow = schedWrap.querySelector('.vp-day');
    if (dayRow && getComputedStyle(dayRow).display === 'table-row') hh += dayRow.offsetHeight;
    // Late in the day there may not be enough rows below to bring the heading
    // to the top, so pad the end of the list just enough.
    var end = $('vp-sched-end');
    if (!end) {
      end = document.createElement('tr'); end.id = 'vp-sched-end'; end.className = 'vp-end';
      end.innerHTML = '<td colspan="7">End of ' + (weekOpen ? 'week' : 'day') + '</td>';
      $('vp-sched-list').appendChild(end);
    }
    end.firstChild.style.height = '';
    var need = (h.offsetTop - hh) + schedWrap.clientHeight - schedWrap.scrollHeight;
    if (need > 0) end.firstChild.style.height = (end.offsetHeight + need) + 'px';
    schedWrap.scrollTop = h.offsetTop - hh;
  }
  $('vp-sched-now').addEventListener('click', function () {
    if (!$('vp-sched-list').querySelector('.is-current-session')) return;
    jumpToCurrent();
  });
  // Day View / Week View (owner, 2026-12-19; were "Lock to today" / "Unlock week"): the button names the
  // view it switches to. Set here too, so the page from before the rename reads the same.
  function weekLabel() {
    var b = $('vp-sched-week'); if (!b) return;
    b.textContent = weekOpen ? 'Day View' : 'Week View';
    b.removeAttribute('aria-pressed');
    b.title = weekOpen ? 'Show today\'s sessions only' : 'Show every session this week';
  }
  weekLabel();
  $('vp-sched-week').addEventListener('click', function () {
    weekOpen = !weekOpen; weekLabel();
    jumpPending = true; loadSchedule();
  });
  function loadBooking(b, examCode, opts) {
    opts = opts || { mode: 'review' };
    // Loading the same applicant and exam again keeps the record already started, not a second one.
    var same = ws.recId && !ws.reported && ws.bookingId === b.id && exam() === (examCode || b.exams[0]) ? { id: ws.recId, started: ws.started, sw: ws.sw } : null;
    newApplicant();
    // What a Team Lead SET in Setup is what the next room works from.
    var su = suLatest(b), sd = su ? su.data : {}, nm = suName(sd) || b.name;
    ws.bookingId = b.id; ws.scheduled = b.start;
    ws.applicant = nm; el.applicant.value = nm;
    ws.date = b.date; el.date.value = b.date;
    ws.slot = b.session; el.slot.value = b.session;
    ws.meta = { callsign: (sd.callsign || b.callsign || '').toUpperCase(), city: sd.city || b.city, state: sd.state || b.state, exams: b.exams, start: b.start,
      age: b.age != null ? b.age : sd.age ? +sd.age : null, frn: b.frn, pin: b.pin, bookedAs: nm !== b.name ? b.name : '', score: b.score || '', astatus: astatusOf(b),
      setup: su ? { data: sd, by: su.by, byName: su.byName, at: su.at } : null, times: (b.times || []).slice() };
    ws.times = (b.times || []).map(function (t) { return Object.assign({}, t); });
    sessAdd('Load');   // Load adds 2 hours before the portal locks (owner, 2026-12-13)
    setSq(b.sq || '', b.sq ? (b.sqBy || 'the booking sheet') : '');
    ws.age = ws.meta.age > 0 ? ws.meta.age : null; el.age.value = ws.age == null ? '' : ws.age;   // every age, not only youth (2026-12-13)
    var x = examCode || b.exams[0];
    qsa('input[name="dash-exam"]').forEach(function (r) { r.checked = r.value === x; });
    el.examRoom.value = el.myRoom.value; ws.examRoom = el.myRoom.value;
    // BUG-01: Loading is the start of testing as far as the schedule is concerned, stopwatch or not.
    if (same) { ws.recId = same.id; ws.started = same.started; ws.sw = same.sw; }
    else { ws.recId = uid(); ws.started = new Date().toISOString(); ws.recSent = false; ws.startAuth = null; }
    ws.loadedAt = new Date().toISOString();   // an EVICT after this unloads it
    // Loading is not starting (owner, 2026-12-15): nothing goes on the exam record until START.
    syncExam(); saveWs(); renderMeta(); renderSchedule(); loadObs(); assignMe(true); applyLayout();
    logEvent('load', 'Loaded applicant', b.name + ' · ' + (opts.mode === 'review' ? 'Review Purposes Only' : 'Start ' + x) + ' · ' + sessionLabel(b.session) + ' ' + centralClock(b.start));
    sendStart(b, x, opts);
    if (b.frn === undefined && b.pin === undefined && b.id && !b.replacement) {
      // A VE: the FRN and PIN come only for the applicant being examined.
      call('exam.ids', { bookingId: b.id, applicant: b.name }).then(function (res) {
        if (ws.bookingId !== b.id || !ws.meta) return;
        ws.meta.frn = res.frn; ws.meta.pin = res.pin; saveWs(); renderMeta();
      }).catch(function (err) { say(el.status, 'FRN and PIN: ' + err.message, 'error'); });
    }
  }
  /*
   * Load reason and Start (owner, 2026-12-15). The dialog lists Review Purposes Only and Start KT / AG /
   * AE with what the eligibility rules say for each; the server checks it all again (exam.start).
   */
  var ld = null;
  function startOk() { return !!(ws.startAuth && ws.recId && ws.startAuth.recId === ws.recId && ws.startAuth.exam === exam()); }
  function openLoadDlg(b, examCode, startOnly) {
    var name = b ? (function () { var su = suLatest(b); return (su && suName(su.data)) || b.name; })() : el.applicant.value.trim();
    if (!name) { say(el.status, 'Enter the applicant name first.', 'error'); return; }
    ld = { b: b, name: name, startOnly: !!startOnly, preset: examCode || (b && b.exams[0]) || exam(), elig: null };
    $('vp-ld-h').textContent = (startOnly ? 'Start an exam: ' : 'Load ') + name;
    $('vp-ld-sub').textContent = b ? 'Booked for ' + (b.exams.join(' + ') || '—') + ' · ' + sessionLabel(b.session) + ' ' + centralClock(b.start) : 'Walk-in (no booking)';
    $('vp-ld-go').textContent = startOnly ? 'Authorize start' : 'Load';
    $('vp-ld-list').innerHTML = '<p class="vp-empty">Checking eligibility…</p>';
    $('vp-ld-msg').textContent = ''; $('vp-ld-explain').value = ''; $('vp-ld-verbal').checked = false;
    $('vp-ld-verbal-row').hidden = true; $('vp-ld-explain-row').hidden = true;
    $('vp-ld-dlg').hidden = false;
    call('exam.elig', { bookingId: b ? b.id : '', applicant: name, date: b ? b.date : el.date.value, slot: b ? b.session : el.slot.value })
      .then(function (res) { if (!ld) return; ld.elig = res.exams; ldRender(); })
      .catch(function (err) { $('vp-ld-list').innerHTML = '<p class="dash-status is-error">' + esc(err.message) + '</p>'; });
  }
  function ldRender() {
    var e = ld.elig, rows = [];
    if (!ld.startOnly) rows.push('<label class="vp-ld__opt"><input type="radio" name="vp-ld-why" value="review"> <strong>Review Purposes Only</strong>' +
      '<span class="vp-ld__why">No timer, not an attempt, no change to history.</span></label>');
    ['KT', 'AG', 'AE'].forEach(function (k) {
      var x = e[k], dis = !x.ok && !x.canOverride;
      rows.push('<label class="vp-ld__opt' + (x.ok ? ' is-ok' : x.canOverride ? ' is-ovr' : ' is-no') + '"><input type="radio" name="vp-ld-why" value="' + k + '"' + (dis ? ' disabled' : '') + '> ' +
        '<strong>Start ' + k + '</strong> <span class="vp-ld__badge">' + (x.ok ? (x.courtesy ? '✓ courtesy' : '✓ eligible') : x.canOverride ? '⚠ ' + esc(x.need) + ' override' : '✗ needs ' + esc(x.need)) + '</span>' +
        '<span class="vp-ld__why">' + esc(x.why) + '</span></label>');
    });
    $('vp-ld-list').innerHTML = rows.join('');
    var pick = e[ld.preset] && e[ld.preset].ok ? ld.preset : ld.startOnly ? (['KT', 'AG', 'AE'].filter(function (k) { return e[k].ok; })[0] || '') : 'review';
    var r = document.querySelector('input[name="vp-ld-why"][value="' + pick + '"]'); if (r) r.checked = true;
    ldSync();
  }
  function ldPick() { var r = document.querySelector('input[name="vp-ld-why"]:checked'); return r ? r.value : ''; }
  function ldSync() {
    var k = ldPick(), x = ld && ld.elig && ld.elig[k];
    $('vp-ld-verbal-row').hidden = !(x && x.verbal);
    $('vp-ld-verbal-exam').textContent = k;
    $('vp-ld-explain-row').hidden = !(x && !x.ok);
  }
  if ($('vp-ld-list')) $('vp-ld-list').addEventListener('change', ldSync);
  if ($('vp-ld-cancel')) $('vp-ld-cancel').addEventListener('click', function () { $('vp-ld-dlg').hidden = true; ld = null; });
  if ($('vp-ld-form')) $('vp-ld-form').addEventListener('submit', function (e) {
    e.preventDefault();
    if (!ld || !ld.elig) return;
    var k = ldPick(), x = ld.elig[k], msg = $('vp-ld-msg');
    if (!k) { msg.textContent = 'Choose why you are loading.'; return; }
    var opts = { mode: k === 'review' ? 'review' : 'start', verbal: $('vp-ld-verbal').checked, explain: $('vp-ld-explain').value.trim() };
    if (x && x.verbal && !opts.verbal) { msg.textContent = 'Ask the applicant first, and tick that they said yes.'; return; }
    if (x && !x.ok && opts.explain.length < 10) { msg.textContent = 'Write why this exception is allowed.'; $('vp-ld-explain').focus(); return; }
    $('vp-ld-dlg').hidden = true;
    var st = ld; ld = null;
    if (st.startOnly) {
      // Same applicant: a new exam record unless this one has not gone to the server yet.
      if (!ws.recId || ws.recSent || ws.reported) { ws.recId = uid(); ws.recSent = false; ws.reported = false; ws.started = new Date().toISOString(); ws.sw = { acc: 0, since: null }; ws.score = null; el.score.value = ''; }
      qsa('input[name="dash-exam"]').forEach(function (r) { r.checked = r.value === k; });
      syncExam(); saveWs(); swRender();
      sendStart(st.b, k, opts);
    } else loadBooking(st.b, k === 'review' ? st.preset : k, opts);
  });
  function sendStart(b, x, opts) {
    var name = el.applicant.value.trim();
    ws.startAuth = null; saveWs(); authRender();
    call('exam.start', { mode: opts.mode, exam: opts.mode === 'review' ? '' : x, recId: ws.recId, bookingId: b ? b.id : '', applicant: name,
      date: b ? b.date : el.date.value, slot: b ? b.session : el.slot.value, verbal: !!opts.verbal, explain: opts.explain || '' }).then(function (res) {
      if (opts.mode === 'review') {
        say(el.status, 'Loaded ' + name + ' for review. Nothing is timed or recorded as an attempt. Choose Start exam… when the exam begins.', 'ok');
      } else {
        ws.startAuth = { recId: ws.recId, exam: x, override: !!res.override, courtesy: !!res.courtesy, why: res.why || '' }; saveWs();
        say(el.status, (res.override ? 'OVERRIDE recorded. ' : res.courtesy ? 'Courtesy proceed. ' : '') + name + ' may start ' + x + '. Press START when the exam begins.', 'ok');
      }
      authRender(); renderSchedule();
      loadSchedule().then(renderInfo).catch(function () {});   // the Exam record shows the new line
    }).catch(function (err) { authRender(); say(el.status, err.message, 'error'); });
  }
  function authRender() {
    var a = $('dash-auth'); if (!a) return;
    var on = startOk(), loaded = !!el.applicant.value.trim();
    a.textContent = !loaded ? '' : on ? 'Start ' + ws.startAuth.exam + ' allowed' + (ws.startAuth.override ? ' (override)' : ws.startAuth.courtesy ? ' (courtesy)' : '') : 'Loaded for review: not started';
    a.className = 'vp-auth' + (on ? ' is-ok' : loaded ? ' is-review' : '');
    $('dash-startdlg').hidden = !loaded || (on && !ws.reported);
  }
  if ($('dash-startdlg')) $('dash-startdlg').addEventListener('click', function () {
    var b = bookings.filter(function (x) { return x.id === ws.bookingId; })[0] || null;
    openLoadDlg(b, exam(), true);
  });
  $('vp-sched-list').addEventListener('click', function (e) {
    var nb = e.target.closest('[data-notes]');
    if (nb) { openNotes(bookings.filter(function (x) { return x.id === nb.getAttribute('data-notes'); })[0]); return; }
    var pb = e.target.closest('[data-pull]'), ub = e.target.closest('[data-unpull]');
    if (pb || ub) {
      var pbk = bookings.filter(function (x) { return x.id === (pb ? pb.getAttribute('data-pull') : ub.getAttribute('data-unpull')); })[0];
      if (pbk) (pb ? pullAsk : returnAsk)(pbk);
      return;
    }
    var btn = e.target.closest('[data-load]'); if (!btn) return;
    var b = bookings.filter(function (x) { return x.id === btn.getAttribute('data-load'); })[0]; if (!b) return;
    var examCode = btn.getAttribute('data-exam');
    var checks = [];
    if (ws.recId && !ws.reported && examStarted()) checks.push('<p>' + esc(el.applicant.value || 'The current applicant') + ' has not been reported yet.</p>');
    if (b.status === 'In progress' && b.ve !== me.call) checks.push('<p>' + esc(b.ve) + ' already has ' + esc(b.name) + ' in progress.</p>');
    if (b.status === 'Done') checks.push('<p>' + esc(b.name) + ' is already done' + (b.ve ? ' (' + esc(b.ve) + ')' : '') + '. Loading starts another exam record; the finished one stays as it is.</p>');
    if (b.date !== centralDate()) checks.push('<p>' + esc(b.name) + ' is booked for ' + esc(dayLabel(b.date, true)) + ', not today.</p>');
    // Load goes straight in (owner, 2026-12-21: the Load dialog waited on the eligibility check and slowed
    // every load). The applicant comes in loaded, not started; Start exam… in Exam Details checks
    // eligibility and allows the start. The warnings above still ask first.
    var go = function () { loadBooking(b, examCode || null, { mode: 'review' }); };
    // Booked in another session today (owner, 2026-12-21): pull them into this one, or load them in theirs.
    var pTo = pullTo(b);
    if (pTo) {
      var pFrom = b.bookedSession || b.session;
      checks.push('<p>' + pullBooked(b) + ' Pull Into ' + esc(pTo) +
        ' lists them under ' + esc(pTo) + ' for today, counts them in its rooms, and posts the result to the ' + esc(pTo) + ' chat; the booking is not changed. ' +
        'Load in ' + esc(pFrom) + ' moves your screen to ' + esc(pFrom) + ' instead.</p>');
      ask('Load ' + b.name + '?', checks.join(''), 'Pull Into ' + pTo + ' and Load', false, 'Load in ' + pFrom).then(function (ch) {
        if (ch === 'alt') { go(); return; }
        if (!ch) return;
        pullSend(b, pTo).then(function () { go(); pullSay('✓ ' + b.name + ' pulled into ' + pTo + ' from ' + pFrom + ' and loaded', 'ok'); },
          function (err) { pullSay(err.message, 'error'); });
      });
      return;
    }
    if (!checks.length) { go(); return; }
    ask('Load ' + b.name + '?', checks.join(''), 'Continue').then(function (ok) { if (ok) go(); });
  });

  /*
   * Pull In (owner, 2026-12-21): an applicant who comes early or late is pulled into the session shown,
   * so nobody changes session. For that day they list under it, count in its rooms, and the result posts
   * to its chat; Return puts them back under the booked session. The booking itself is not changed.
   * Team Lead and up, or the MOVE rule (Admin and up, or a VE whose task is ZOOM, ADMN or ASET); Code.gs
   * pull_ enforces it.
   */
  function pullAllowed() { return !!me && (can('lead') || canMoveHere()); }
  /** The session to pull this applicant into (the session shown, today), or ''. */
  function pullTo(b) {
    var cur = el.slot.value, today = centralDate();
    if (!b || !cur || b.date !== today || el.date.value !== today || !pullAllowed()) return '';
    if (b.replacement || b.status === 'Pending' || b.status === 'Rescheduled' || pullShut(b)) return '';
    return vSlot(b.session) === vSlot(cur) ? '' : cur;
  }
  // Only a finished exam (Done) or a disposition (Closed) stops Pull In: a late arrival may well have been
  // SET as No Show in Setup earlier in the day.
  function pullShut(b) { return b.status === 'Done' || b.status === 'Closed'; }
  function canReturn(b) { return !!(b && b.pulled && b.date === centralDate() && !pullShut(b) && pullAllowed()); }
  function pullSay(msg, kind) { say($('vp-sched-status') || el.status, msg, kind); }
  /** "is booked in WN · Very Late Night at 11:00 PM", and where they were pulled to, if anywhere. */
  function pullBooked(b) {
    var from = b.bookedSession || b.session;
    return esc(b.name) + ' is booked in ' + esc(sessionLabel(from)) + ' at ' + esc(centralClock(b.start)) +
      (b.pulled ? ' and was pulled into ' + esc(b.session) + ' by ' + esc(b.pulled.by) : '') + '.';
  }
  /** Sends the pull (to the booked session = Return) and shows it at once; the list refreshes after. */
  function pullSend(b, to) {
    var from = b.bookedSession || b.session;
    return call('applicant.pull', { bookingId: b.id, applicant: b.name, date: b.date, slot: el.slot.value, from: from, to: to }).then(function () {
      b.bookedSession = from; b.session = to;
      b.pulled = to === from ? null : { from: from, by: me.call, name: me.name, at: new Date().toISOString() };
      renderSchedule(); try { renderRooms(); } catch (e) {}
      loadSchedule();
    });
  }
  function pullAsk(b) {
    var to = pullTo(b); if (!to) return;
    var from = b.bookedSession || b.session;
    ask('Pull ' + b.name + ' Into ' + to,
      '<p>' + pullBooked(b) + '</p>' +
      '<p>Pulled into ' + esc(sessionLabel(to)) + ', this applicant is listed under ' + esc(to) + ' for today, counts in its rooms, and the result posts to the ' +
      esc(to) + ' chat. The booking itself is not changed. Return to ' + esc(from) + ' undoes it.</p>', 'Pull Into ' + to).then(function (ok) {
      if (!ok) return;
      pullSend(b, to).then(function () { pullSay('✓ ' + b.name + ' pulled into ' + to + ' from ' + from, 'ok'); }, function (err) { pullSay(err.message, 'error'); });
    });
  }
  function returnAsk(b) {
    if (!canReturn(b)) return;
    var from = b.pulled.from, cur = b.session;
    ask('Return ' + b.name + ' to ' + from,
      '<p>' + esc(b.name) + ' goes back under ' + esc(sessionLabel(from)) + ', the booked session: listed there, counted in its rooms, and the result posts to the ' +
      esc(from) + ' chat.</p>', 'Return to ' + from).then(function (ok) {
      if (!ok) return;
      pullSend(b, from).then(function () { pullSay('✓ ' + b.name + ' returned to ' + from + ' from ' + cur, 'ok'); }, function (err) { pullSay(err.message, 'error'); });
    });
  }

  /* ======================================== Main Room Setup (Pre-Load) */
  // Team Lead and up, in the Main Room layout: Setup on a row brings the applicant
  // into this pane. Edits never erase: what was there before shows small under
  // the new value. SET saves it all, stamped with who and when.
  var suOpen = null;   // the booking in the Setup pane
  var suDirty = false; // typed in since the last fill or SET
  var SU_TEXT = ['first', 'middle', 'last', 'suffix', 'callsign', 'phone', 'email', 'street', 'city', 'state', 'zip', 'age'];
  // The Setup pane exists only on the page from 2026-12-09 on. The site is synced before
  // VE_Scripts, so for a while this script runs on the older page: without the pane,
  // Setup stays off and nothing below touches it.
  var HAS_SETUP = !!$('vp-setup');
  function setupOn() { var l = work && work.getAttribute('data-layout'); return !!(HAS_SETUP && me && rank(me.role) >= 1 && (l === 'main' || l === 'setup')); }
  function suShow() {
    if (!HAS_SETUP) return;
    var on = setupOn();
    ($('vp-side') || $('vp-setup')).hidden = !on;   // vp-side holds the Tracker and Setup on the newer page
    if ($('vp-side') && $('vp-setup').parentNode !== $('vp-side')) $('vp-setup').hidden = !on;   // the Setup layout: its own pane under ASET
    work.classList.toggle('has-setup', on && work.getAttribute('data-layout') === 'main');
    if (on) tkRender();
    if (on && !suOpen && ws.suId) {
      var b = bookings.filter(function (x) { return x.id === ws.suId; })[0];
      if (b) suPick(b, true);
    }
  }
  if (HAS_SETUP) fillSelect($('vp-su-sq'), SQ.concat([['OTHER', 'Other']]), 'SQ Needed');
  /** What the booking sheet says, as the first value of each field. */
  function suBase(b) {
    return Object.assign(splitName(b.name), { callsign: (b.callsign || '').toUpperCase(), city: b.city || '', state: b.state || '',
      zip: b.zip || '', street: b.street || '',   // from the booking sheet (owner, 2026-12-15: ZIPs were not coming in)
      phone: b.phone || '', email: b.email || '', sq: b.sq || '', age: b.age > 0 ? String(b.age) : '' });
  }
  /** Each value a field has had, oldest first: the booking, then every SET that changed it. */
  function suTrail(b, key) {
    var base = suBase(b), out = [];
    var val = function (d) { return key === 'name' ? suName(d) : String(d[key] || ''); };
    var first = val(base);
    if (first) out.push({ v: first, by: 'booking' });
    (b.setup || []).forEach(function (x) {
      var v = val(x.data);
      if (v && (!out.length || out[out.length - 1].v !== v)) out.push({ v: v, by: x.by, at: x.at });
    });
    return out;
  }
  function suWasHtml(trail, now) {
    var earlier = trail.filter(function (t) { return t.v !== now; });
    // Newest first, each once.
    var seen = {};
    return earlier.reverse().filter(function (t) { if (seen[t.v]) return false; seen[t.v] = 1; return true; }).map(function (t) {
      return '<span class="vp-su-old">was ' + esc(key2(t.v)) + ' <span class="vp-su-by">' + (t.by === 'booking' ? 'booked' : esc(t.by) + ' ' + esc(centralClock(t.at))) + '</span></span>';
    }).join('');
    function key2(v) { return v; }
  }
  function suVal(k) { return ($('vp-su-' + k).value || '').trim(); }
  function suData() {
    var d = {};
    SU_TEXT.forEach(function (k) { var v = suVal(k); if (v) d[k] = k === 'callsign' ? v.toUpperCase() : v; });
    var sq = $('vp-su-sq').value;
    if (sq === 'OTHER') { var o = $('vp-su-sqother').value.trim(); if (o) d.sq = 'OTHER:' + o; }
    else if (sq) d.sq = sq;
    d.origin = (qs('input[name="vp-su-origin"]:checked') || {}).value || 'D';
    d.code = (qs('input[name="vp-su-code"]:checked') || {}).value || 'F';
    d.vec = $('vp-su-vec').value;
    if (d.vec === 'Other' && $('vp-su-vecother').value.trim()) d.vecOther = $('vp-su-vecother').value.trim();
    if ($('vp-su-handiham').checked) { d.handiham = '1'; if ($('vp-su-handi').value) d.handi = $('vp-su-handi').value; }
    if ($('vp-su-audio2') && $('vp-su-audio2').checked) d.audio2 = '1';
    if ($('vp-su-device')) d.device = $('vp-su-device').value || '2nd DEVICE';
    d.astatus = $('vp-su-astatus').value;
    if ($('vp-su-trouble') && $('vp-su-trouble').value) { d.trouble = $('vp-su-trouble').value; if ($('vp-su-troublenote').value.trim()) d.troubleNote = $('vp-su-troublenote').value.trim(); }
    if ($('vp-su-aroom').value) d.aroom = $('vp-su-aroom').value;
    if ($('vp-su-aphase').value) d.aphase = $('vp-su-aphase').value;
    if ($('vp-su-notes').value.trim()) d.notes = $('vp-su-notes').value.trim();
    return d;
  }
  /** Accommodation in words: "2nd Dev for Audio", "HandiHam Deaf", or both. */
  function accomText(d) {
    return [d.audio2 ? '2nd Dev for Audio' : '', d.handiham ? 'HandiHam' + (d.handi ? ' ' + d.handi : '') : ''].filter(Boolean).join(' ');
  }
  /*
   * Zoom Labeler (owner, 2026-12-11), from this pane as it is now:
   *   1: Full name COMP *Setup Status* Issues Accommodation
   *   2: Full name 2nd Device (*Setup Status* exams) Issues Accommodation
   */
  function zoomLabels() {
    var b = suOpen; if (!b || !$('vp-zl-1')) return;
    var d = suData(), name = suName(d) || b.name, code = d.code || 'F', acc = accomText(d), iss = d.trouble || '';
    var join = function (a) { return a.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim(); };
    // Owner, 2026-12-12: "Gray Sample COMP *F*" and "Gray Sample 2nd DEVICE (*F* AG)".
    $('vp-zl-1').value = join([name, 'COMP', '*' + code + '*', iss, acc]);
    $('vp-zl-2').value = join([name, d.device || '2nd DEVICE', '(*' + code + '*' + ((b.exams || []).length ? ' ' + b.exams.join(' ') : '') + ')', iss, acc]);
  }
  function suHeader() {
    var b = suOpen; if (!b) return;
    zoomLabels();
    var now = suName(suData()) || b.name;
    $('vp-su-name').textContent = now;
    $('vp-su-was-name').innerHTML = suWasHtml(suTrail(b, 'name'), now);
    $('vp-su-meta').innerHTML = [esc(centralClock(b.start)) + ' CT', esc(sessionLabel(b.session)), examBadges(b.exams) + (b.score ? ' <strong class="vp-score-done mono">' + esc(b.score) + '</strong>' : ''),
      b.frn || b.pin ? '<span class="mono">FRN ' + esc(b.frn || '—') + ' · PIN ' + esc(b.pin || '—') + '</span>' : ''].filter(Boolean).join(' · ');
  }
  function suWas() {
    var b = suOpen; if (!b) return;
    qsa('#vp-setup [data-was]').forEach(function (n) {
      var k = n.getAttribute('data-was');
      var now = k === 'sq' ? (suData().sq || '') : suVal(k);
      var trail = suTrail(b, k).map(function (t) { return k === 'sq' ? Object.assign({}, t, { v: t.v }) : t; });
      n.innerHTML = suWasHtml(trail, now).replace(/was OTHER:/g, 'was ');
    });
    suHeader();
  }
  function suFill(b) {
    if (typeof suLockRender === 'function') try { suLockRender(b); } catch (e) {}
    if (typeof moveRender === 'function') try { moveRender(); } catch (e) {}
    var su = suLatest(b), d = Object.assign({}, suBase(b), { origin: 'D', code: 'F', vec: 'ARRL', astatus: 'Scheduled' }, su ? su.data : {});
    // A finished exam starts clear: no room, no Mode, Setup Status back to F, not Testing.
    if (b.status === 'Done') { d.aroom = ''; d.aphase = ''; d.code = 'F'; if (d.astatus === 'Testing') d.astatus = 'Scheduled'; }
    SU_TEXT.forEach(function (k) { $('vp-su-' + k).value = d[k] || ''; });
    var sq = d.sq || '';
    $('vp-su-sq').value = sq.indexOf('OTHER:') === 0 ? 'OTHER' : sq;
    $('vp-su-sqother').value = sq.indexOf('OTHER:') === 0 ? sq.slice(6) : '';
    $('vp-su-sqother').hidden = $('vp-su-sq').value !== 'OTHER';
    qsa('input[name="vp-su-origin"]').forEach(function (r) { r.checked = r.value === d.origin; });
    qsa('input[name="vp-su-code"]').forEach(function (r) { r.checked = r.value === d.code; });
    $('vp-su-vec').value = d.vec; $('vp-su-vecother').value = d.vecOther || ''; $('vp-su-vecother').hidden = d.vec !== 'Other';
    $('vp-su-handiham').checked = !!d.handiham; $('vp-su-handi').value = d.handi || ''; $('vp-su-handi').disabled = !d.handiham;
    if ($('vp-su-audio2')) { $('vp-su-audio2').checked = !!d.audio2; $('vp-su-device').value = d.device || '2nd DEVICE'; }
    $('vp-su-astatus').value = d.astatus || 'Scheduled';
    if ($('vp-su-trouble')) { $('vp-su-trouble').value = d.trouble || ''; $('vp-su-troublenote').value = d.troubleNote || ''; $('vp-su-troublenote').disabled = !d.trouble; }
    $('vp-su-aroom').value = d.aroom || ''; $('vp-su-aphase').value = d.aphase || '';
    $('vp-su-notes').value = d.notes || '';
    // A deleted age stays blank, even if an older SET carried one (2026-12-17).
    $('vp-su-age').value = b.age != null ? String(b.age) : b.ageCleared ? '' : (d.age || '');
    ageDelRender();
    suDirty = false;
    suHistory(b);
  }
  /** A Setup history's shape: how many entries, and who made the last one and how. Not the time: this
   *  screen's own MOVE shows at once with this computer's clock and comes back with the server's. */
  function suSig(b) {
    var l = (b && b.setup) || [], x = l[l.length - 1];
    return l.length + (x ? '|' + x.by + '|' + (x.how || '') : '');
  }
  function suHistory(b) {
    var list = (b.setup || []).slice().reverse();
    $('vp-su-hist').hidden = !list.length;
    $('vp-su-hist-list').innerHTML = list.map(function (x) {
      return '<li><strong>' + esc(x.byName || x.by) + ' ' + esc(x.by) + '</strong> ' + esc(dayLabel(centralDate(new Date(x.at)))) + ' ' + esc(centralClock(x.at)) + ' CT' +
        '<span class="vp-sub">' + esc(suName(x.data)) + ' · ' + suChips(x) + '</span></li>';
    }).join('');
    var last = list[0];
    var verb = last && last.how === 'move' ? 'Last MOVE by ' : last && last.how === 'evict' ? 'EVICTED by ' : 'Last SET by ';
    say($('vp-su-status'), last ? verb + (last.byName || last.by) + ' ' + last.by + ', ' + centralClock(last.at) + ' CT' : 'Not SET yet', last ? 'ok' : '');
  }
  function suPick(b, quiet) {
    suOpen = b; ws.suId = b.id; ws.suAt = new Date().toISOString(); saveWs();
    // With ASET on, the applicant's line in ASET opens, whatever opened Setup: the Tracker, Session Applicants
    // or ASET itself (owner, 2026-12-19). In the Setup layout Setup is its own pane right under ASET; in the
    // Overlord Layout it is under the Applicant Tracker on the right (asetPlaceSetup).
    if (asetOn()) { asetSu = b.id; asetPlaceSetup(); }
    $('vp-su-empty').hidden = true; $('vp-su-form').hidden = false;
    suFill(b); suWas(); renderSchedule();
    // Overlord Layout (owner, 2026-12-21): Setup is already on screen beside Session Applicants, so choosing
    // Setup only fills it; nothing scrolls, neither the page nor ASET (each pick used to nudge the page).
    var still = olStill();
    if (asetOn() && !still) asetScrollTo(b.id);
    if (!quiet) {
      if (!still) $('vp-setup').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      logEvent('setup', 'Opened Setup', b.name + ' · ' + sessionLabel(b.session) + ' ' + centralClock(b.start));
    }
  }
  function olStill() { return !!work && work.getAttribute('data-layout') === 'main' && work.getAttribute('data-screen') === 'ol'; }   // the Overlord Layout
  function suClose() {
    suOpen = null; ws.suId = null; saveWs();
    if (asetSu) { asetSu = null; asetSuShow(false); try { asetRender(); } catch (e) {} }   // with ASET on, Close also folds it away
    $('vp-su-empty').hidden = false; $('vp-su-form').hidden = true; renderSchedule();
  }

  /* ================================================ Applicant Tracker */
  // Every applicant SET with a Room or Mode on the day shown. Groups, in order:
  // Observation (longest timer first), Waiting Room (earliest exam first), Tech Support
  // and Setup (longest timer first), then anything else (Testing).
  //   WR (light blue): 5 min before the exam it flashes slowly; at the exam time a 2 s
  //     alarm and it alternates highlight and lettering; 10 min late a 3 s alarm and
  //     it alternates blue and yellow.
  //   Observation (green): room flashes; at 1 min the line flashes 4 s, at 2 min 5 s;
  //     from 3 min it keeps flashing (no sound before 5 min); at 5 min a 5 s alarm and rapid
  //     flashing; at 10 min a loud alarm that repeats until acknowledged (each
  //     Acknowledge pauses it 5 minutes) and it flashes red, yellow, orange, yellow.
  // Only in the Main Room layout: Team Leads and above hear the alarms; the 10-minute
  // Observation alarm and its banner reach everyone in that layout. An Overlord's alarms
  // last 1 second, and their Silence All leaves only the flashing.
  var TK_CLOSED = ['Cancelled', 'Rescheduled', 'Duplicate', 'Dismissed', 'Terminated', 'No Show', 'Complete', 'Done', 'Finished'];
  var TK_GROUP = { obs: 0, wr: 1, ts: 2, setup: 3, test: 4, other: 5 };
  var tkRows = [];
  ws.tkFired = ws.tkFired || {};
  ws.tkAck = ws.tkAck || {};
  ws.tkPend = ws.tkPend || {};   // booking id -> the alarm waiting for Acknowledge
  var tkPlaying = {};            // booking id -> the sound playing now, so Acknowledge can cut it short
  [ws.tkFired, ws.tkAck].forEach(function (o) { Object.keys(o).forEach(function (k) { if (Date.now() - o[k] > 172800000) delete o[k]; }); });
  // Alarms before the 10-minute Observation mark are for Team Leads and up; that one is for everyone.
  // All of it only in the Main Room layout (owner, 2026-12-10).
  // The Tracker exists only on the page from 2026-12-10 on (VE_Scripts is deployed after the site).
  var HAS_TRACK = !!$('vp-track');
  function tkMain() { var l = work && work.getAttribute('data-layout'); return !!(HAS_TRACK && (l === 'main' || l === 'setup')); }   // the Setup layout has the Tracker too (2026-12-17)
  function tkLead() { return !!(me && rank(me.role) >= 1 && tkMain()); }
  function tkOn() { return !!(me && tkMain()); }
  function tkOverlord() { return can('alarm.brief'); }
  /** When the applicant went into their current Room and Mode: the first SET of that run. */
  function tkSince(b) {
    var l = b.setup || [], cur = suLatest(b), at = cur.at;
    for (var i = l.length - 2; i >= 0; i--) {
      if ((l[i].data.aroom || '') === (cur.data.aroom || '') && (l[i].data.aphase || '') === (cur.data.aphase || '')) at = l[i].at; else break;
    }
    return new Date(at).getTime();
  }
  /*
   * Total time present (owner, 2026-12-16): from the first time the applicant was placed in any room
   * until they leave. Moving between rooms does not reset it; only the main timer (this room and mode)
   * starts over on a move. Leaving (Departed, or no room) ends the stretch; a later return starts a new one.
   */
  function tkTotalSince(b) {
    var l = b.setup || [], at = null;
    var present = function (dd) { return !!dd.aroom && dd.aphase !== 'Departed' && TK_CLOSED.indexOf(dd.astatus) < 0; };
    for (var i = l.length - 1; i >= 0; i--) { if (present(l[i].data)) at = l[i].at; else break; }
    return at ? new Date(at).getTime() : tkSince(b);
  }
  function tkGroup(d) {
    // In the Waiting Room the waiting-room rules apply, whatever Mode is set (owner, 2026-12-16).
    return d.aphase === 'Testing' ? 'test' : d.aroom === 'WR' ? 'wr' : d.aphase === 'Observation' ? 'obs' : d.aphase === 'Tech Support' ? 'ts' : d.aphase === 'Setup' ? 'setup' : 'other';
  }
  /*
   * One state per applicant in the tracker (owner, 2026-12-15): while their exam is running they are
   * Testing, whatever Mode Setup last had; otherwise the Mode they were moved to. Never Waiting and
   * Testing at once.
   */
  function tkData(b, su) {
    var d = Object.assign({}, su.data);
    if (b.status === 'In progress' && !b.forced) { d.aphase = 'Testing'; if (d.aroom === 'WR') d.aroom = (b.where && b.where.room) || ''; }
    return d;
  }
  function tkBuild() {
    var day = el.date.value;
    tkRows = bookings.filter(function (b) {
      var su = suLatest(b);
      if (!su || b.date !== day || finished(b) || b.status === 'Pending') return false;
      // Force Stop takes the applicant out of the tracker (owner, 2026-12-15). A SET after the stop
      // (a new Room or Mode) brings them back.
      if (b.forced && (!b.forced.at || new Date(su.at).getTime() <= new Date(b.forced.at).getTime())) return false;
      return (su.data.aroom || su.data.aphase) && su.data.aphase !== 'Departed' && TK_CLOSED.indexOf(su.data.astatus) < 0;
    }).map(function (b) {
      var su = suLatest(b), d = tkData(b, su);
      return { b: b, d: d, g: tkGroup(d), since: tkSince(b), total: tkTotalSince(b), key: b.id + '|' + su.at };
    }).sort(function (x, y) {
      if (x.g !== y.g) return TK_GROUP[x.g] - TK_GROUP[y.g];
      if (x.g === 'wr') return x.b.start < y.b.start ? -1 : x.b.start > y.b.start ? 1 : 0;
      return x.since - y.since;                    // longest timer first
    });
  }
  function tkRender() {
    if (!tkOn()) { tkRows = []; tkBanner([]); return; }
    tkSoundLabel();
    tkBuild();
    if (!$('vp-side').hidden) {
      $('vp-tk-empty').hidden = !!tkRows.length;
      $('vp-tk-count').textContent = tkRows.length ? tkRows.length + ' tracked' : '';
      var TK_LABEL = { obs: 'Observation', wr: 'Waiting Room', ts: 'Tech Support', setup: 'Setup', test: 'Testing', other: 'Other' };
      $('vp-tk-list').innerHTML = tkRows.map(function (r, i) {
        var b = r.b, d = r.d, sq = d.sq || b.sq, code = d.code || 'F';
        // A divider line, with the group's name, where each group starts.
        var head = !i || tkRows[i - 1].g !== r.g ? '<li class="vp-tk__grp vp-tk__grp--' + r.g + '" role="presentation"><span>' + TK_LABEL[r.g] + '</span></li>' : '';
        return head + '<li class="vp-tk__row" data-tk="' + esc(b.id) + '" tabindex="0" title="Open ' + esc(suName(d) || b.name) + ' in Setup">' +
          '<span class="vp-tk__time mono">' + esc(centralClock(b.start)) + '</span>' +
          '<span class="vp-tk__room">' + esc((b.where && b.where.room) || d.aroom || '—') + '</span>' +
          '<span class="vp-tk__name">' + esc(suName(d) || b.name) + '</span>' +
          '<span class="vp-tk__timer mono"><span data-tk-timer title="Time in this room and mode; starts over on a move">00:00</span>' +
          '<small class="vp-tk__total" data-tk-total title="Total time present since first placed in a room">Σ 00:00</small></span>' +
          '<span class="vp-tk__facts">' + bookingChip(b) + (b.exams.length ? examBadges(b.exams) : '') +
            '<span class="vp-tk__mode">' + esc((d.aphase || '—').toUpperCase()) + '</span>' +
            '<span>SQ ' + (sq ? esc(sqText(sq)) : '<span class="vp-sqtag is-needed">Needed</span>') + '</span>' +
            '<span>Age ' + ageHtml(b.age != null ? b.age : d.age ? +d.age : null) + '</span>' +   // the Mode above is the state; no second status here
            '<span title="' + (d.origin === 'F' ? 'International' : 'Domestic') + '">' + originShort(d) + '</span>' +
            // Setup Status letter in bold, then the trouble flag in brackets: "F · Foxtrot [TTA]".
            '<span title="Setup Status"><strong>' + esc(code) + '</strong> · ' + esc(SETUP_CODE[code]) +
              (d.trouble ? ' <strong class="vp-tk__trouble" title="' + esc(TROUBLE[d.trouble] + (d.troubleNote ? ': ' + d.troubleNote : '')) + '">[' + esc(d.trouble) + ']</strong>' : '') + '</span>' +
          '</span>' +
          '<button type="button" class="btn vp-tk__ack" data-tk-ack hidden>Acknowledge</button></li>';
      }).join('');
    }
    tkTick();
  }
  /*
   * Alarm steps (owner, 2026-12-10, 3:14 PM):
   *   WR, from the exam time: at the time 1 s (low buzz); 10 and 15 min late 2 s;
   *     then every 5 min 3 s, 4 s, 5 s … (one second longer each time).
   *   Observation, from when it was SET: 5 and 10 min 1 s; 15 min the siren that
   *     repeats until acknowledged, with the banner on every tab.
   * fire names the step (each sounds once), sound and secs say what it plays.
   */
  /*
   * Alarm steps (owner, 2026-12-11, 11:36 AM). level is the loudness, 0 to 1.
   *   WR, from the exam time: at the time a 1 s low buzz (0.25); 10 and 15 min late a 1 s
   *     two-tone (0.25); then every 5 min a two-tone at 0.5, 2 s at 20 min and 1 s longer
   *     each time (25 min 3 s, 30 min 4 s …).
   *   Observation, from when it was SET: 10 min a 1 s low buzz (0.25); the siren (0.9) that
   *     repeats until acknowledged, with the banner on every tab: at 15 min for the Zoom
   *     operator, at 20 min for everyone else (owner, 2026-12-11, 11:58 AM).
   */
  function tkState(r, now) {
    var t = (now - r.since) / 1000, g = 'vp-tk__row tk-' + r.g;
    if (r.g === 'obs') {
      /* Observation steps (owner, 2026-12-17), every one 5 minutes later for Super Admin and up:
         room tag flashes from the start; brief whole-line flash 3:00-3:04 and 4:00-4:05; green flash
         (0.5 s) from 5 min; rapid green (0.25 s) plus a 1 s low buzz at 10 min; the siren at 15 min
         for the Zoom operator (function ZOOM), 20 min for everyone else. */
      var D = tkObsDelay(), u = t - D;
      if (u >= tkSirenAt()) return { cls: g + ' tk-obs-crit', crit: true };
      if (u >= 600) return { cls: g + ' tk-obs-rapid', fire: 'obs10', sound: 'buzz', secs: 1, level: 0.25, due: r.since + (600 + D) * 1000, label: 'Observation ' + (10 + D / 60) + ' min' };
      if (u >= 300) return { cls: g + ' tk-obs-flash' };
      if ((u >= 180 && u < 184) || (u >= 240 && u < 245)) return { cls: g + ' tk-obs-flash' };
      return { cls: g };
    }
    if (r.g === 'wr') {
      var start = new Date(r.b.start).getTime(), late = (now - start) / 60000;
      if (late >= 20) {
        var n = Math.floor(late / 5) * 5;           // 20, 25, 30 …
        return { cls: g + ' tk-wr-late', fire: 'wr' + n, sound: 'alarm', secs: 2 + (n - 20) / 5, level: 0.5, due: start + n * 60000, label: 'Waiting room ' + n + ' min late' };
      }
      if (late >= 15) return { cls: g + ' tk-wr-late', fire: 'wr15', sound: 'alarm', secs: 1, level: 0.25, due: start + 900000, label: 'Waiting room 15 min late' };
      if (late >= 10) return { cls: g + ' tk-wr-late', fire: 'wr10', sound: 'alarm', secs: 1, level: 0.25, due: start + 600000, label: 'Waiting room 10 min late' };
      // Nothing at all (no flash, no sound) until the scheduled exam time has passed (owner, 2026-12-16).
      if (late > 0) return { cls: g + ' tk-wr-due', fire: 'wr0', sound: 'buzz', secs: 1, level: 0.25, due: start, label: 'Waiting room exam time passed' };
    }
    return { cls: g };
  }
  function tkSirenAt() { return saZoom() ? 900 : 1200; }
  function tkObsDelay() { return me && rank(ROLE_ALIAS[me.role] || me.role) >= rank('Super Admin') ? 300 : 0; }   // seconds
  var TK_PAUSE = 300000;   // Acknowledge pauses the siren 5 minutes
  function tkAcked(r, now) { return ws.tkAck[r.key] && now - ws.tkAck[r.key] < TK_PAUSE; }
  var tkNextLoud = 0;
  function tkTick() {
    try { asetAlarmPaint(); } catch (e) {}
    asetAlarm = {};
    if (!tkOn() || !tkRows || !tkRows.length) { tkBanner([]); tkHush(); if (HAS_TRACK) $('vp-track').classList.remove('tk-pane-flash'); return; }
    var now = nowMs(), shown = !$('vp-side').hidden, crits = [], paneFlash = false;
    tkRows.forEach(function (r) {
      var st = tkState(r, now);
      if (st.crit && !tkAcked(r, now)) crits.push(r);
      asetAlarm[r.b.id] = st.crit ? 'crit' : / tk-(obs-flash|obs-rapid|wr-due|wr-late)/.test(st.cls) ? 'on' : '';
      if (shown) {
        var row = $('vp-tk-list').querySelector('[data-tk="' + CSS.escape(r.b.id) + '"]');
        if (row) {
          row.querySelector('[data-tk-timer]').textContent = fmtDur(Math.max(0, (now - r.since) / 1000));
          var tot = row.querySelector('[data-tk-total]');
          if (tot) tot.textContent = 'Σ ' + fmtDur(Math.max(0, (now - Math.min(r.total, r.since)) / 1000));
          if (row.className !== st.cls) row.className = st.cls;
          // Acknowledge shows on a line from its alarm until someone at this computer acknowledges it.
          var ack = row.querySelector('[data-tk-ack]'), paused = st.crit && tkAcked(r, now);
          ack.hidden = !(st.crit || ws.tkPend[r.b.id]);
          ack.textContent = paused ? 'Paused ' + fmtDur((TK_PAUSE - (now - ws.tkAck[r.key])) / 1000) : 'Acknowledge';
          ack.disabled = !!paused;
          ack.classList.toggle('is-due', !ack.hidden && !paused);
        }
      }
      // Every 5 minutes held in Observation, the whole tracker flashes yellow for 2 seconds.
      if (r.g === 'obs') { var held = (now - r.since) / 1000 - tkObsDelay(); if (held >= 300 && held % 300 < 2) paneFlash = true; }
      if (st.fire && !st.crit && tkLead()) {
        var k = r.key + '|' + st.fire;
        if (!ws.tkFired[k]) {
          ws.tkFired[k] = Date.now(); saveWs();
          // Sound only an alarm that just came due, not one long past when the page was opened.
          if (now - st.due < 60000) { tkSound(st.sound, r.b.id, st.secs, st.level); ws.tkPend[r.b.id] = st.label; saveWs(); }
          logEvent('tracker', st.label + ' alarm (' + (tkOverlord() ? 1 : st.secs) + ' s)', tkWho(r));
        }
      }
      if (st.crit && !ws.tkFired[r.key + '|obs15']) {
        ws.tkFired[r.key + '|obs15'] = Date.now(); saveWs();
        logEvent('tracker', 'Observation ' + (tkSirenAt() + tkObsDelay()) / 60 + ' min siren', tkWho(r));
      }
    });
    $('vp-track').classList.toggle('tk-pane-flash', paneFlash && shown);
    // The siren repeats until every one is acknowledged. Everyone in the layout hears this one.
    // The siren repeats every 2.6 s until acknowledged; for an Overlord it sounds once.
    if (crits.length && Date.now() >= tkNextLoud) {
      var once = tkOverlord(), k15 = crits[0].key + '|siren1';
      if (!once || !ws.tkFired[k15]) { tkSound('siren', crits[0].b.id); if (once) { ws.tkFired[k15] = Date.now(); saveWs(); } }
      tkNextLoud = Date.now() + 2600;
    }
    if (!crits.length && tkPlaying.loud) tkHush();
    tkBanner(crits);
  }
  function tkWho(r) { return (suName(r.d) || r.b.name) + ' · ' + (r.d.aroom || '—') + ' · ' + centralClock(r.b.start); }
  /** Over every tab: an Observation past 10 minutes, with Acknowledge, for every Team Lead and up. */
  function tkBanner(crits) {
    var box = $('vp-tk-alert'); if (!box) return;
    box.hidden = !crits.length;
    if (!crits.length) { box.innerHTML = ''; return; }
    var now = nowMs();
    var html = crits.map(function (r) {
      return '<p><strong>' + esc(suName(r.d) || r.b.name) + '</strong> has been in Observation in ' + esc(r.d.aroom || 'an unknown room') +
        ' for <span class="mono" data-tk-since="' + r.since + '"></span>. <button type="button" class="btn" data-tk-ack-key="' + esc(r.key) + '">Acknowledge</button></p>';
    }).join('');
    if (box.getAttribute('data-html') !== html) { box.innerHTML = html; box.setAttribute('data-html', html); }
    qsa('#vp-tk-alert [data-tk-since]').forEach(function (n) { n.textContent = fmtDur((now - +n.getAttribute('data-tk-since')) / 1000); });
  }
  function tkAck(key) {
    var r = tkRows.filter(function (x) { return x.key === key; })[0]; if (!r) return;
    var crit = tkState(r, nowMs()).crit, what = crit ? 'Observation ' + (tkSirenAt() + tkObsDelay()) / 60 + ' min' : (ws.tkPend[r.b.id] || '');
    if (crit) { ws.tkAck[key] = nowMs(); tkNextLoud = 0; }
    delete ws.tkPend[r.b.id]; saveWs();
    // Stop the sound now instead of letting it run out.
    [r.b.id].concat(crit ? ['loud'] : []).forEach(function (k) { var o = tkPlaying[k]; if (o) { try { o.stop(); } catch (e) {} delete tkPlaying[k]; } });
    logEvent('tracker', 'Acknowledged ' + what + ' alarm' + (crit ? ' (paused 5 min)' : ''), tkWho(r));
    tkTick();
  }
  document.addEventListener('click', function (e) {
    var a = e.target.closest('[data-tk-ack-key]'); if (a) { tkAck(a.getAttribute('data-tk-ack-key')); return; }
    var b = e.target.closest('[data-tk-ack]');
    if (b) { e.stopPropagation(); var row = b.closest('[data-tk]'); var r = tkRows.filter(function (x) { return x.b.id === row.getAttribute('data-tk'); })[0]; if (r) tkAck(r.key); }
  }, true);
  /* Sounds: made in the browser, no files. Browsers allow sound only after a click on the page. */
  var tkAudio = null;
  function tkUnlock() {
    try {
      tkAudio = tkAudio || new (window.AudioContext || window.webkitAudioContext)();
      if (tkAudio.state === 'suspended') tkAudio.resume();
    } catch (e) {}
    if (!HAS_TRACK) return;
    $('vp-tk-unlock').hidden = true; $('vp-tk-unlock2').hidden = true;
  }
  ['pointerdown', 'keydown'].forEach(function (ev) { document.addEventListener(ev, tkUnlock, { capture: true }); });
  /** Stop every sound playing now. */
  function tkHush() {
    Object.keys(tkPlaying).forEach(function (id) { try { tkPlaying[id].stop(); } catch (e) {} delete tkPlaying[id]; });
  }
  /**
   * kind: buzz (low), alarm (two tones), siren (rising sweep). secs: how long. level: 0 to 1.
   * Team Lead and up hear every tracker alarm; everyone else in the Main Room layout hears
   * only the siren, at the lowest level. Sound Off mutes all but the siren, which drops to
   * the lowest level; an Overlord's Silence All mutes the siren too. An Overlord's alarms last 1 s.
   */
  var TK_LOWEST = 0.05;
  function tkSound(kind, id, secs, level) {
    if (!tkOn() || quiet()) return;
    var low = false;
    if (kind === 'siren') {
      if (settings.tkMute && tkOverlord()) return;
      low = settings.tkMute || (!tkLead() && !saZoom());   // the Zoom operator hears it at full level
    } else if (settings.tkMute || !tkLead()) return;
    if (!tkAudio || tkAudio.state !== 'running') { $('vp-tk-unlock').hidden = false; $('vp-tk-unlock2').hidden = false; return; }
    var a = tkAudio, t0 = a.currentTime, g = a.createGain(), o = a.createOscillator();
    secs = kind === 'siren' ? 2.4 : (secs || 1);
    if (tkOverlord()) secs = 1;
    level = low ? TK_LOWEST : kind === 'siren' ? 0.9 : (level || 0.25);
    g.gain.value = 0.0001; g.connect(a.destination); o.connect(g);
    if (kind === 'buzz') {                       // low buzz
      o.type = 'square'; o.frequency.value = 160; g.gain.setValueAtTime(level, t0);
    } else if (kind === 'siren') {               // rising siren sweep
      o.type = 'sawtooth';
      for (var j = 0; j < 4; j++) { o.frequency.setValueAtTime(600, t0 + j * 0.6); o.frequency.linearRampToValueAtTime(1400, t0 + j * 0.6 + 0.55); }
      g.gain.setValueAtTime(level, t0);
    } else {                                     // two-tone alarm
      o.type = 'triangle';
      for (var i = 0; i < Math.ceil(secs * 4); i++) { o.frequency.setValueAtTime(i % 2 ? 660 : 990, t0 + i * 0.25); g.gain.setValueAtTime(i % 2 ? level * 0.7 : level, t0 + i * 0.25); }
    }
    g.gain.setValueAtTime(0.0001, t0 + secs);
    o.start(t0); o.stop(t0 + secs + 0.05);
    var slot = kind === 'siren' ? 'loud' : id;
    if (slot) { tkPlaying[slot] = o; o.onended = function () { if (tkPlaying[slot] === o) delete tkPlaying[slot]; }; }
  }
  function tkSoundLabel() {
    setToggle($('vp-tk-sound'), !settings.tkMute);
    $('vp-tk-sound').textContent = settings.tkMute ? (tkOverlord() ? 'All Silenced' : 'Sound Off') : (tkOverlord() ? 'Silence All' : 'Sound On');
    $('vp-tk-sound').title = tkOverlord() ? 'Silence every alarm; only the flashing is left' : 'Mute the alarms; the Observation siren drops to its lowest level';
  }
  if (HAS_TRACK) {
  tkSoundLabel();
  $('vp-tk-sound').addEventListener('click', function () {
    settings.tkMute = !settings.tkMute; saveSettings(['tkMute']);
    tkSoundLabel();
    if (settings.tkMute) tkHush();
    else { tkUnlock(); tkSound('buzz', null, 1, 0.25); }   // a sample, so they know it works
  });
  $('vp-tk-list').addEventListener('click', function (e) {
    if (e.target.closest('[data-tk-ack]')) return;
    var row = e.target.closest('[data-tk]'); if (!row) return;
    var b = bookings.filter(function (x) { return x.id === row.getAttribute('data-tk'); })[0];
    if (b) suPick(b);
  });
  $('vp-tk-list').addEventListener('keydown', function (e) { if (e.key === 'Enter' && e.target.matches('[data-tk]')) e.target.click(); });
  }

  /* ================================================ Room Status Bar */
  // WR and R0-R10 for the session in My Session. Off: a plain square. On: lit.
  // With a task (Observation, Setup, Tech Support, Testing) it grows to "R2 - Observation"
  // and, while empty (available), is lit solid. With an applicant in it the name is
  // added and it flashes slowly. A room with no task is always off (WR excepted). A Team Lead and up taps a room to turn it on or off and
  // sets its task from ▾ (Overlord only, owner 2026-12-11). Where applicants are
  // comes from Setup's Room and from VEs loading or timing them in their room (RM2 = R2).
  var ROOM_IDS = ['WR', 'R0', 'R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7', 'R8', 'R9', 'R10'];
  var ROOM_TASK_CLASS = { 'Observation': 'obs', 'Setup': 'setup', 'Tech Support': 'ts', 'Testing': 'test', 'Reserved': 'res', 'Available': 'avail' };
  var sessionVes = {};   // date|slot -> VEs checked in, with room and function
  var rooms = ROOM_IDS.map(function (id) { return { room: id, on: id === 'WR', task: '' }; }), roomsFor = '';
  var roomsDirtyAt = 0;   // when this computer last changed a room; older refreshes do not undo it
  var roomsPending = 0;   // room changes sent and not yet answered: refreshes keep this computer's rooms meanwhile
  function roomsTouched() { roomsDirtyAt = Date.now(); }
  function roomsSend(action, data) {
    roomsPending++; roomsTouched();
    return call(action, data).then(function (res) { roomsPending--; roomsTouched(); return res; },
      function (err) { roomsPending--; roomsTouched(); throw err; });
  }
  /** Applicants in each room now: on the day shown, not Done, not Departed. */
  function roomOccupants() {
    var occ = {};
    bookings.forEach(function (b) {
      if (b.date !== el.date.value || finished(b) || b.status === 'Pending' || !b.where || !b.where.room) return;
      if (el.slot.value && b.session && vSlot(b.session) !== vSlot(el.slot.value)) return;   // rooms belong to the session shown (XA… count as XP)
      (occ[b.where.room] = occ[b.where.room] || []).push(b);
    });
    return occ;
  }
  /*
   * Team Lead pane (owner, 2026-12-17), Team Lead and up, right under the Room Status Bar. A small box
   * per room: "R3 - Testing" (WR - Waiting, R0 - Setup, R2 - Closed, R4 - Available…), the applicants in
   * it with their exam codes, a line, then every VE checked in to it: callsign, first name, check-in
   * time, function. A Testing room's number turns red with fewer than 3 VEs and orange with 3.
   */
  /*
   * ExamTools in the Team Lead pane (owner, 2026-12-19): a VE checked in here who is not on the session's
   * ExamTools roster shows blue; a VE on the ExamTools roster who is not checked in here shows orange, in
   * a box of their own (they have no room). The team leads kept on ExamTools by design are not listed, as
   * on the Session Board. The roster is the bot's reading of ExamTools (every 5 minutes, MAIN sessions
   * only, so none for Specials), fetched with the read-only session.roster for the session the pane
   * shows, at most every 3 minutes and only while the pane is open and the page is in view.
   */
  var tlEt = { key: '', at: 0, busy: false, calls: null, updated: '', prot: [], ves: [] };
  function tlEtFor(date, slot) {
    var key = date + '|' + slot;
    if (key !== tlEt.key) tlEt = { key: key, at: 0, busy: false, calls: null, updated: '', prot: [], ves: [] };
    if (slot && !tlEt.busy && Date.now() - tlEt.at > 180000 && !document.hidden) {
      tlEt.busy = true;
      call('session.roster', { date: date, slot: slot }).then(function (res) {
        if (tlEt.key !== key) return;
        var et = res && res.examtools;
        tlEt.calls = et && et.calls ? et.calls.map(function (c) { return String(c).toUpperCase(); }) : null;
        tlEt.updated = et && et.updated || '';
        tlEt.prot = (res && res.etProtected || []).map(function (c) { return String(c).toUpperCase(); });
        tlEt.ves = res && res.ves || [];
        tlEt.at = Date.now(); tlEt.busy = false;
        try { renderRooms(); } catch (e) {}
      }, function () { if (tlEt.key === key) { tlEt.at = Date.now(); tlEt.busy = false; } });   // try again in 3 minutes
    }
    return tlEt;
  }
  // The pane's key (on the page) gains the orange line here, so the page in service needs no change.
  (function () {
    var key = document.querySelector('#vp-tl .vp-tl__key');
    if (key && !key.querySelector('.vp-tl__vkey')) key.insertAdjacentHTML('beforeend',
      ' <span class="vp-tl__vkey is-noet">VE</span> Checked in, not on ExamTools <span class="vp-tl__vkey is-etonly">VE</span> On ExamTools, not checked in');
  })();
  function renderTL(occ) {
    var pane = $('vp-tl'), grid = $('vp-tl-grid'); if (!pane || !grid) return;
    // Not in the Timer or Reader layouts; hidden (folded) by default in the Setup layout (owner, 2026-12-17).
    var lay = work ? work.getAttribute('data-layout') : '';
    var on = !!me && rank(me.role) >= 1 && lay !== 'time' && lay !== 'read';
    pane.hidden = !on; if (!on) { tlApply(); return; }
    var folded = lay === 'setup' ? ws.tlFoldSetup !== false : !!ws.tlFold;
    grid.hidden = folded; $('vp-tl-fold').textContent = folded ? 'Show' : 'Hide'; $('vp-tl-fold').setAttribute('aria-expanded', String(!folded));
    tlApply();
    if (folded) return;
    var ves = sessionVes[el.date.value + '|' + el.slot.value] || sessionVes[vKey(el.date.value + '|' + el.slot.value)] || [];
    var et = tlEtFor(el.date.value, el.slot.value);
    var etWhen = et.updated ? ' (ExamTools read ' + utcTime(et.updated) + 'Z)' : '';
    var inCalls = ves.map(function (v) { return String(v.call).toUpperCase(); });
    var etOnly = (et.calls || []).filter(function (c) { return inCalls.indexOf(c) < 0 && et.prot.indexOf(c) < 0; });
    var etBox = !etOnly.length ? '' : '<div class="vp-tl__box vp-tl--etonly"><div class="vp-tl__bh">ExamTools - Not Checked In</div><ul class="vp-tl__ves">' +
      etOnly.map(function (c) {
        var rv = et.ves.filter(function (v) { return String(v.call).toUpperCase() === c; })[0];
        // Not on this session's roster at all: the VE Manifest has the name, if this screen has loaded it.
        if (!rv) rv = (manifest || []).filter(function (m) { return String(m.call).toUpperCase() === c; }).map(function (m) { return { call: c, name: m.name }; })[0];
        var first = rv ? String(rv.name || '').trim().split(/\s+/)[0] || '' : '';
        if (/^sample$/i.test(first)) first = String(rv.name || '').trim().split(/\s+/).pop();   // demo names start "Sample"
        return '<li class="is-etonly" title="' + esc(c + ' is on the ExamTools session but not checked in here' + (rv && rv.absent ? ' (marked absent)' : '') + etWhen + '.') + '">' +
          '<span class="vp-tl__vc mono">' + esc(c) + '</span>' + (first ? ' <span class="vp-tl__vn">' + esc(first) + '</span>' : '') +
          (rv && rv.absent ? ' <span class="vp-tl__vf">Absent</span>' : '') + '<span class="sr-only"> (not checked in)</span></li>';
      }).join('') + '</ul></div>';
    grid.innerHTML = etBox + rooms.map(function (r) {
      var people = occ[r.room] || [];
      var open = r.room === 'WR' ? r.on : r.on && !!r.task;
      var mode = r.room === 'WR' ? (open || people.length ? 'Waiting' : 'Closed') : (open ? r.task : people.length ? 'Occupied' : 'Closed');
      var rm = r.room === 'WR' ? 'WR' : 'RM' + r.room.slice(1);
      var here = ves.filter(function (v) { return v.room === rm; }).sort(function (a, b) { return (a.checkin || '').localeCompare(b.checkin || ''); });
      var warn = mode === 'Testing' ? (here.length < 3 ? ' is-short3' : here.length < 4 ? ' is-short4' : '') : '';
      var kind = r.room === 'WR' ? 'wr' : open ? (ROOM_TASK_CLASS[r.task] || 'on') : 'off';
      var apps = people.map(function (b) {
        var s = suLatest(b), nm = (s && suName(s.data)) || b.name;
        var ex = (b.exams && b.exams.length ? b.exams : [b.exam || '']).join(' ');
        return '<li><span class="vp-tl__an">' + esc(nm) + '</span> <span class="vp-tl__ax">' + esc(ex) + '</span></li>';
      }).join('');
      var vl = here.map(function (v) {
        var first = String(v.name || '').trim().split(/\s+/)[0] || '';
        if (/^sample$/i.test(first)) first = String(v.name || '').trim().split(/\s+/).pop();   // demo names start "Sample"
        var noEt = !!et.calls && et.calls.indexOf(String(v.call).toUpperCase()) < 0;
        return '<li' + (noEt ? ' class="is-noet" title="' + esc(v.call + ' is checked in here but not on the ExamTools session' + etWhen + '. Use Add VE to add them.') + '"' : '') + '>' +
          '<span class="vp-tl__vc mono">' + esc(v.call) + '</span> <span class="vp-tl__vn">' + esc(first) + '</span>' +
          ' <span class="vp-tl__vt mono">' + (v.checkin ? esc(clock24(v.checkin)) : '—') + '</span> <span class="vp-tl__vf">' + esc(v.func || '—') + '</span>' +
          (noEt ? '<span class="sr-only"> (not on ExamTools)</span>' : '') + '</li>';
      }).join('');
      return '<div class="vp-tl__box vp-tl--' + kind + (open ? '' : ' is-closed') + '">' +
        '<div class="vp-tl__bh"><span class="vp-tl__id' + warn + '"' + (warn ? ' title="' + here.length + ' VE' + (here.length === 1 ? '' : 's') + ' checked in"' : '') + '>' + esc(r.room) + '</span> - ' + esc(mode) + '</div>' +
        (apps ? '<ul class="vp-tl__apps">' + apps + '</ul>' : '<div class="vp-tl__none">No applicants</div>') +
        '<hr class="vp-tl__hr">' +
        (vl ? '<ul class="vp-tl__ves">' + vl + '</ul>' : '<div class="vp-tl__none">No VEs</div>') +
      '</div>';
    }).join('');
  }
  if ($('vp-tl-fold')) $('vp-tl-fold').addEventListener('click', function () {
    if (work && work.getAttribute('data-layout') === 'setup') ws.tlFoldSetup = ws.tlFoldSetup === false; else ws.tlFold = !ws.tlFold;
    saveWs(); renderRooms();
  });
  /*
   * One row (owner, 2026-12-17): the pane can be cut down to its first row of room boxes (button,
   * remembered on this computer). In the Team Lead Layout the pane also pins under the Room Status Bar:
   * scrolled down, it cuts itself to one row and stays at the top; scrolled back up, it opens to full
   * size again (unless One row is on).
   */
  var tlStuck = false, tlFullH = 0;
  // Team Lead Layout, and the Overlord Layout (owner, 2026-12-19). Not on a phone (2026-12-19): pinned under
  // the two-row Room Status Bar it covered a third of a 390 px screen, and nearly half at 320 px.
  var tlPhone = window.matchMedia ? window.matchMedia('(max-width: 40rem)') : { matches: false };
  function tlSticky() { return (ws.layout === 'tl' || ws.layout === 'ol') && !tlPhone.matches; }
  if (tlPhone.addEventListener) tlPhone.addEventListener('change', function () { try { tlApply(); stickRooms(); } catch (e) {} });
  function tlRowsFit(pane, grid) {
    // One row: open rooms only; + Row adds rows, closed rooms after the open ones (owner, 2026-12-17).
    var rowOn = pane.classList.contains('is-row'), want = Math.max(1, ws.tlRows || 1);
    pane.classList.toggle('is-row1', rowOn && want === 1);
    if (rowOn) {
      var tops = [], gTop = grid.getBoundingClientRect().top;
      [].forEach.call(grid.children, function (c) { if (!c.offsetHeight) return; var t = Math.round(c.getBoundingClientRect().top - gTop); if (tops.indexOf(t) < 0) tops.push(t); });
      tops.sort(function (a, b) { return a - b; });
      var h = tops.length > want ? tops[want] - 4 : grid.scrollHeight;
      grid.style.setProperty('--tl-row-h', Math.max(20, h) + 'px');
      if ($('vp-tl-more')) $('vp-tl-more').hidden = tops.length <= want && !(want === 1 && grid.querySelector('.vp-tl__box.is-closed'));
    } else if ($('vp-tl-more')) $('vp-tl-more').hidden = true;
  }
  function tlApply() {
    var pane = $('vp-tl'), grid = $('vp-tl-grid'); if (!pane || !grid) return;
    var sticky = tlSticky() && !pane.hidden;
    if (!sticky) tlStuck = false;
    // Smooth pinning (2026-12-17): the space the pane takes on the page never changes. When it cuts
    // itself to one row, a bottom margin makes up the difference, so nothing below it moves and the
    // browser never shifts the scroll position (which made it jerk up and down).
    pane.style.marginBottom = '';
    pane.classList.remove('is-stuck');
    pane.classList.toggle('is-row', !!ws.tlRow);
    tlRowsFit(pane, grid);
    if (!(sticky && tlStuck)) tlFullH = pane.offsetHeight;   // its size in place, before any pinning
    pane.classList.toggle('is-sticky', sticky);
    if (sticky && tlStuck) {
      pane.classList.add('is-stuck', 'is-row');
      tlRowsFit(pane, grid);
      var mb = parseFloat(getComputedStyle(pane).marginBottom) || 0;
      pane.style.marginBottom = (mb + Math.max(0, tlFullH - pane.offsetHeight)) + 'px';
    }
    var rb = $('vp-tl-row'); if (!rb) return;   // a page from before 2026-12-17 (2:20 PM) has no One row button
    rb.setAttribute('aria-pressed', String(!!ws.tlRow)); rb.classList.toggle('is-on', !!ws.tlRow);
    rb.textContent = ws.tlRow ? 'All rows' : 'One row';
  }
  /* My Room shrinks to one line (owner, 2026-12-17): only its heading row (room, session, state). */
  function myRoomFold() {
    var f = !!ws.myRoomFold, box = $('vp-myroom'), b = $('vp-myroom-fold');
    if (!box || !b) return;   // a page from before 2026-12-17 (2:45 PM) has no One line button
    box.classList.toggle('is-folded', f);
    b.textContent = f ? 'Open' : 'One line'; b.setAttribute('aria-expanded', String(!f));
  }
  // Guarded: the new script must also run on the page before 2026-12-17 (2:20 PM), which has none of these.
  if ($('vp-myroom-fold')) $('vp-myroom-fold').addEventListener('click', function () { ws.myRoomFold = !ws.myRoomFold; saveWs(); myRoomFold(); try { stickRooms(); } catch (e) {} });
  if ($('vp-tl-row')) $('vp-tl-row').addEventListener('click', function () { ws.tlRow = !ws.tlRow; ws.tlRows = 1; saveWs(); tlApply(); });
  if ($('vp-tl-more')) $('vp-tl-more').addEventListener('click', function () { ws.tlRows = (ws.tlRows || 1) + 1; saveWs(); tlApply(); });
  if ($('vp-layout')) $('vp-layout').addEventListener('change', function () { setTimeout(function () { try { renderRooms(); } catch (e) {} tlApply(); tlScroll(); try { stickRooms(); } catch (e) {} }, 0); });
  /*
   * Setup layout, a short pause (owner, 2026-12-17): scrolling the page with the mouse wheel or trackpad,
   * when the top of Reader Applicant reaches the Room Status Bar the page stops there for about 1.2
   * seconds, holding Reader Applicant beside ASET (and everything under them) still, then scrolls on.
   * Going back up it pauses at the same place. Scrolling inside the ASET list, Setup or the Reader Script
   * is not affected.
   */
  // Watches the page's own scrolling (wheel, trackpad, keys, the scroll bar, and a wheel over the
  // Reader Script, which the page never sees as a wheel), so the pause works wherever the pointer is.
  var setupHold = 0, setupLastY = window.scrollY, setupHoldTimer = 0;
  function setupPausePoint() {
    var c = $('vp-cur'), stk = $('vp-stick'); if (!c || !c.offsetHeight) return 0;
    return Math.round(c.getBoundingClientRect().top + window.scrollY - (stk ? stk.offsetHeight : 0) - 6);
  }
  function setupRelease() { setupHold = 0; document.documentElement.classList.remove('vp-scroll-hold'); setupLastY = window.scrollY; }
  window.addEventListener('scroll', function () {
    var y = window.scrollY;
    if (!work || work.getAttribute('data-layout') !== 'setup') { setupLastY = y; return; }
    if (setupHold) return;
    var t = setupPausePoint();
    if (t > 0 && ((setupLastY < t - 1 && y >= t - 1) || (setupLastY > t + 1 && y <= t + 1))) {
      setupHold = Date.now() + 1200;
      document.documentElement.classList.add('vp-scroll-hold');   // the page cannot scroll for the moment
      window.scrollTo(0, t);
      clearTimeout(setupHoldTimer); setupHoldTimer = setTimeout(setupRelease, 1200);
      setupLastY = t; return;
    }
    setupLastY = y;
  }, { passive: true });
  function tlScroll() {
    if (!tlSticky()) return;
    var s = $('vp-tl-sentinel'), stk = $('vp-stick'); if (!s) return;
    var stuck = s.getBoundingClientRect().top < (stk ? stk.offsetHeight : 0) - 1;
    if (stuck !== tlStuck) { tlStuck = stuck; tlApply(); try { stickRooms(); } catch (e) {} }
  }
  var tlRaf = 0;
  window.addEventListener('scroll', function () { if (!tlRaf) tlRaf = requestAnimationFrame(function () { tlRaf = 0; tlScroll(); }); }, { passive: true });
  function renderRooms() {
    var bar = $('vp-rooms'); if (!bar || !me) return;
    // Only an Overlord sets the indicators (owner, 2026-12-11); everyone else just sees them.
    var occ = roomOccupants(), lead = roomBoss();
    try { renderTL(occ); } catch (e) { if (window.console) console.error('renderTL', e); }
    bar.classList.toggle('is-lead', lead);
    bar.innerHTML = rooms.map(function (r) {
      // A room with no task is always off (WR excepted: it follows the Zoom). An applicant in it lights it.
      var people = occ[r.room] || [], on = (r.room === 'WR' ? r.on : r.on && !!r.task) || people.length > 0 || !!r.ready || !!r.notReady || !!r.help;   // READY / NOT READY / HELP light it
      var names = people.map(function (b) { var s = suLatest(b); return (s && suName(s.data)) || b.name; });
      var kind = ROOM_TASK_CLASS[r.task] || '';
      var cls = 'vp-room' + (on ? ' is-on' : ' is-off') + (r.room === 'WR' ? ' vp-room--wr' : '') + (kind ? ' vp-room--' + kind : '') +
        (on && (r.task || people.length) ? ' is-big' : '') +
        // Solid while available; flashing only while an applicant is in it (owner, 2026-12-11).
        (people.length ? ' is-occupied' : (r.task && on ? ' is-available' : '')) +
        // READY: rapid yellow flash while marked READY, Testing or Tech Support, and empty.
        (roomReady(r, people) ? ' is-ready' : '') +
        // NOT READY (owner, 2026-12-13): maroon with the reason; it outranks READY.
        (r.notReady && on ? ' is-notready' : '') +
        // HELP NEEDED (owner, 2026-12-15): a red/yellow flashing border on top of whatever the room shows.
        (r.help ? ' is-help' : '');
      var label = r.room + (r.task && on ? ' - ' + r.task : '');   // off: just the room
      var title = label + (on ? '' : ' (off)') + (people.length ? ': ' + names.join(', ') : r.task ? ' (available)' : '') +
        (roomReady(r, people) ? ', READY (' + (r.readyBy || '') + ')' : '') +
        (r.notReady && on ? ', NOT READY: ' + (r.notReadyWhy || '') + ' (' + (r.notReadyBy || '') + ')' : '') +
        (r.help ? ', HELP NEEDED (' + (r.helpBy || '') + ')' + (helpWhyFor(r) ? ': ' + helpWhyFor(r) : '') : '') +
        (lead ? '. Tap to turn ' + (on ? 'off' : 'on') + '; ▾ for its task.' : '');
      return '<div class="' + cls + '" title="' + esc(title) + '">' +
        '<button type="button" class="vp-room__main" data-room="' + r.room + '"' + (lead ? '' : ' tabindex="-1"') + ' aria-pressed="' + on + '">' +
          (r.help ? '<span class="vp-room__help">HELP</span>' + (helpWhyFor(r) ? '<span class="vp-room__helpwhy">' + esc(helpWhyFor(r)) + '</span>' : '') : '') +
          '<span class="vp-room__id">' + esc(label) + '</span>' +
          (r.notReady && on ? '<span class="vp-room__why">NOT READY: ' + esc(r.notReadyWhy || '') + '</span>' :
            roomReady(r, people) ? '<span class="vp-room__rdy">READY</span>' : '') +
          (people.length ? '<span class="vp-room__who">' + esc(names.join(', ')) + '</span>' : '') +
        '</button>' +
        (r.notReady && on && lead ? '<button type="button" class="vp-room__more vp-room__unready" data-room-nrclear="' + r.room + '" title="Clear NOT READY for ' + r.room + '" aria-label="Clear NOT READY for ' + r.room + '">✕</button>' : '') +
        (roomReady(r, people) && lead ? '<button type="button" class="vp-room__more vp-room__unready" data-room-unready="' + r.room + '" title="Turn READY off for ' + r.room + '" aria-label="Turn READY off for ' + r.room + '">✕</button>' : '') +
        ((r.room === 'WR' ? lead || can('evict') : can('room.help')) ? '<button type="button" class="vp-room__more" data-room-menu="' + r.room + '" aria-label="' +
          (r.room === 'WR' ? 'WR: Available, Close, EVICT' : r.room + (lead ? ' task and HELP' : ' HELP')) + '" aria-haspopup="menu">▾</button>' : '') +
        '</div>';
    }).join('');
    // Names get two lines; a room whose names still do not fit gets a third.
    qsa('#vp-rooms .vp-room__who').forEach(function (n) { if (n.scrollHeight > n.clientHeight + 1) n.classList.add('is-3'); });
    renderReady(occ);
  }
  var READY_TASKS = ['Testing', 'Tech Support'];
  /** Super Admin and Overlord run the Room Status Bar (owner, 2026-12-12). */
  function roomBoss() { return can('rooms.set'); }
  // READY flashes while marked and empty; it no longer needs a task (owner, 2026-12-15: READY must just work as a toggle).
  function roomReady(r, people) { return !!(r.ready && !r.notReady && !(people || []).length); }
  /** My Session's READY button, and READY beside the room in Setup's Room list. */
  function renderReady(occ) {
    occ = occ || roomOccupants();
    var btn = $('vp-ready'); if (!btn || !rooms) return;
    var mine = /^RM\d{1,2}$/.test(el.myRoom.value) ? 'R' + el.myRoom.value.slice(2) : '';
    var r = rooms.filter(function (x) { return x.room === mine; })[0];
    var ready = !!(r && roomReady(r, occ[mine]));
    // A toggle (owner, 2026-12-15): usable whenever you are checked in to a room; press again to turn it off.
    // READY clears the room (owner, 2026-12-21): with applicants still listed it asks, then takes them out;
    // only an exam timer running in the room keeps it from being pressed.
    var inRoom = occ[mine] || [], going = inRoom.filter(examRunning);
    var canReady = !!(r && (ready || !going.length));
    btn.textContent = ready ? 'READY ' + mine + ' ✓' : 'READY ' + (mine || '');
    setToggle(btn, ready);
    btn.disabled = !canReady;
    btn.classList.toggle('is-ready', ready);
    btn.title = ready ? mine + ' is READY (' + (r.readyBy || '') + '). Press again to turn READY off.'
      : !r ? 'Choose your room in My room.'
      : r.notReady ? mine + ' is NOT READY (' + (r.notReadyWhy || '') + '). Press READY when the room is back.'
      : going.length ? going.map(roomName).join(', ') + (going.length > 1 ? ' have' : ' has') + ' an exam timer running in ' + mine + '.'
      : inRoom.length ? 'Mark ' + mine + ' READY: ' + inRoom.map(roomName).join(', ') + ' will be taken out of ' + mine + ' first.'
      : 'Mark ' + mine + ' READY for an applicant. Press again to turn it off.';
    try { moveRender(); } catch (e) {}
    qsa('[data-fx="zip"]').forEach(function (n) { n.hidden = !can('fx.zip'); });         // Admin and up
    qsa('[data-fx="popcorn"]').forEach(function (n) { n.hidden = !can('fx.popcorn'); }); // Admin and up
    var hb = $('vp-help');
    if (hb) {
      var hOn = !!(r && r.help);
      hb.hidden = !can('room.help');
      hb.disabled = !mine;
      setToggle(hb, hOn); hb.classList.toggle('is-help', hOn);
      hb.textContent = hOn ? 'HELP ✓' : 'HELP';
      hb.title = !mine ? 'Choose your room first.' : hOn ? mine + ' needs help (' + (r.helpBy || '') + '). Press to clear it.' : 'Call for help in ' + mine + ': its border flashes red and yellow until cleared.';
    }
    var nb = $('vp-notready'), nr = !!(r && r.notReady);
    if (nb) {   // the page in service before 2026-12-13 has no NOT READY
      nb.disabled = !mine;
      setToggle(nb, nr); nb.classList.toggle('is-notready', nr);
      nb.textContent = nr ? 'NOT READY ✓' : 'NOT READY';
      nb.title = !mine ? 'Choose your room in My room.' : nr ? 'NOT READY: ' + (r.notReadyWhy || '') + '. Press again to turn NOT READY off.'
        : 'Mark ' + mine + ' NOT READY (bio break, not enough VEs…). A reason is required.';
    }
    renderMyRoom();
    // The option's value stays the room (R3); only its text gains " · READY".
    qsa('#vp-su-aroom option').forEach(function (o) {
      if (!o.hasAttribute('value')) o.setAttribute('value', o.textContent.replace(/ · READY$/, ''));
      var rr = rooms.filter(function (x) { return x.room === o.value; })[0];
      o.textContent = o.value ? o.value + (rr && roomReady(rr, occ[o.value]) ? ' · READY' : '') : 'Select';
    });
  }
  function setReady(room, ready, clear) {
    var r = rooms.filter(function (x) { return x.room === room; })[0]; if (!r) return;
    var before = Object.assign({}, r); r.ready = ready; r.readyBy = ready ? me.call : '';
    if (ready) { r.notReady = false; r.notReadyWhy = ''; }
    // Applicants still listed in the room go out with READY (owner, 2026-12-21); shown at once.
    var out = (ready && clear || []).map(function (b) { var was = b.where; b.where = { room: '', at: new Date().toISOString() }; return { b: b, was: was }; });
    roomsTouched(); renderRooms();
    var data = { date: el.date.value, slot: el.slot.value, room: room, ready: ready };
    if (out.length) data.clear = out.map(function (o) { return { id: o.b.id, name: o.b.name }; });
    roomsSend('rooms.ready', data).then(function (res) {
      roomsTouched();
      if (res.rooms) { rooms = res.rooms; renderRooms(); }
      if (out.length) loadSchedule();
      say($('vp-checkin-status'), ready ? '✓ ' + room + ' is READY' + (out.length ? '; ' + out.map(function (o) { return roomName(o.b); }).join(', ') + ' taken out of ' + room : '') : room + ' READY off', ready ? 'ok' : '');
    }).catch(function (err) {
      Object.assign(r, before); out.forEach(function (o) { o.b.where = o.was; }); renderRooms(); say($('vp-checkin-status'), err.message, 'error');
    });
  }
  /** An exam timer running now (not paused, not stopped by a Team Lead). */
  function examRunning(b) { return b.status === 'In progress' && !b.forced && !!(b.run && b.run.since); }
  function roomName(b) { var s = suLatest(b); return (s && suName(s.data)) || b.name; }
  /**
   * READY clears the room (owner, 2026-12-21): someone finished outside the portal stayed listed in the
   * room, and its VEs had no way to mark it READY. With anyone still listed, ask first; they are taken
   * out of the room (exam records and Setup stay as they are). A running exam timer refuses it.
   */
  function readyAsk(room) {
    var r = rooms.filter(function (x) { return x.room === room; })[0]; if (!r) return;
    var people = roomOccupants()[room] || [], st = $('vp-checkin-status'), going = people.filter(examRunning);
    if (going.length) { say(st, going.map(roomName).join(', ') + (going.length > 1 ? ' have' : ' has') + ' an exam timer running in ' + room + '. Stop it and send the result first.', 'error'); return; }
    if (!people.length) { setReady(room, true); return; }
    var state = function (b) {
      if (b.status !== 'In progress') return 'No exam started in the portal.';
      var secs = b.forced ? b.forced.secs : b.run ? b.run.acc : 0;
      return b.forced ? 'Timer stopped by ' + b.forced.by + ' at ' + fmtDur(secs) + '; no result sent.' : secs > 0 ? 'Exam paused at ' + fmtDur(secs) + '; no result sent.' : 'Loaded; the exam was not started.';
    };
    ask('Mark ' + room + ' READY', '<p>Still listed in ' + room + ':</p><ul>' + people.map(function (b) {
      return '<li><strong>' + esc(roomName(b)) + '</strong>: ' + esc(state(b)) + '</li>'; }).join('') + '</ul>' +
      '<p>READY takes ' + (people.length > 1 ? 'them' : 'this applicant') + ' out of ' + room + ' and marks ' + room + ' READY. Exam records and Setup stay as they are.</p>',
      'Mark READY').then(function (ok) { if (ok) setReady(room, true, people); });
  }
  /**
   * Who reads a HELP reason (owner, 2026-12-15): the VEs in that room, Team Lead and up, any VE in
   * Room 0, and anyone whose VE task is ADMN, ZOOM or ASET (Code.gs helpFor_ sends it only to them).
   */
  function helpWhyFor(r) {
    if (!r.help || !r.helpWhy) return '';
    var mine = myRoomId(), task = funcList(myPick ? myPick.get() : '').some(function (f) { return f === 'ADMN' || f === 'ZOOM' || f === 'ASET'; });
    return can('lead') || task || mine === 'R0' || mine === r.room ? r.helpWhy : '';
  }
  /** HELP NEEDED on a room (Team Lead and up), with a reason; or cleared. It changes nothing else about the room. */
  function setHelp(room, on) {
    if (on) {   // a reason is required
      $('vp-help-room').textContent = room; $('vp-help-why').value = ''; $('vp-help-msg').textContent = '';
      $('vp-help-dlg').setAttribute('data-room', room); $('vp-help-dlg').hidden = false; $('vp-help-why').focus();
      return;
    }
    sendHelp(room, false, '');
  }
  if ($('vp-help-cancel')) $('vp-help-cancel').addEventListener('click', function () { $('vp-help-dlg').hidden = true; });
  qsa('[data-help-pick]').forEach(function (b) { b.addEventListener('click', function () { $('vp-help-why').value = b.getAttribute('data-help-pick'); $('vp-help-why').focus(); }); });
  if ($('vp-help-form')) $('vp-help-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var why = $('vp-help-why').value.trim();
    if (!why) { $('vp-help-msg').textContent = 'Say what help is needed.'; $('vp-help-why').focus(); return; }
    $('vp-help-dlg').hidden = true;
    sendHelp($('vp-help-dlg').getAttribute('data-room'), true, why);
  });
  function sendHelp(room, on, why) {
    var r = rooms.filter(function (x) { return x.room === room; })[0]; if (!r) return;
    var before = Object.assign({}, r);
    Object.assign(r, { help: on, helpBy: on ? me.call : '', helpWhy: on ? why : '' });
    roomsTouched(); renderRooms();
    roomsSend('rooms.help', { date: el.date.value, slot: el.slot.value, room: room, on: on, why: why }).then(function (res) {
      if (res.rooms) { rooms = res.rooms; renderRooms(); }
      say($('vp-checkin-status'), on ? 'HELP NEEDED in ' + room + '.' : 'HELP cleared in ' + room + '.', on ? 'error' : 'ok');
    }).catch(function (err) { Object.assign(r, before); renderRooms(); say($('vp-checkin-status'), err.message, 'error'); });
  }
  if ($('vp-help')) $('vp-help').addEventListener('click', function () {
    var room = myRoomId(); if (!room) { say($('vp-checkin-status'), 'Choose your room first.', 'error'); return; }
    var r = rooms.filter(function (x) { return x.room === room; })[0];
    setHelp(room, !(r && r.help));
  });
  /** NOT READY with its reason (on), or cleared (off). */
  function setNotReady(room, on, why) {
    var r = rooms.filter(function (x) { return x.room === room; })[0]; if (!r) return;
    var before = Object.assign({}, r);
    Object.assign(r, on ? { notReady: true, notReadyWhy: why, notReadyBy: me.call, ready: false } : { notReady: false, notReadyWhy: '' });
    roomsTouched(); renderRooms();
    roomsSend('rooms.notready', { date: el.date.value, slot: el.slot.value, room: room, on: on, why: why }).then(function (res) {
      if (res.rooms) { rooms = res.rooms; renderRooms(); }
      say($('vp-checkin-status'), on ? room + ' is NOT READY: ' + why : room + ' NOT READY cleared', on ? 'error' : 'ok');
    }).catch(function (err) { Object.assign(r, before); renderRooms(); say($('vp-checkin-status'), err.message, 'error'); });
  }
  function myRoomId() { return /^RM\d{1,2}$/.test(el.myRoom.value) ? 'R' + el.myRoom.value.slice(2) : ''; }
  if ($('vp-nr-dlg')) {
  $('vp-notready').addEventListener('click', function () {
    var room = myRoomId(); if (!room) { say($('vp-checkin-status'), 'Choose your room and check in first.', 'error'); return; }
    var rr = rooms.filter(function (x) { return x.room === room; })[0];
    if (rr && rr.notReady) { ensureIn().then(function () { setNotReady(room, false, ''); }).catch(function () {}); return; }   // a toggle: press again to clear it
    $('vp-nr-room').textContent = room.replace('R', 'RM'); $('vp-nr-why').value = ''; $('vp-nr-msg').textContent = '';
    $('vp-nr-dlg').hidden = false; $('vp-nr-why').focus();
  });
  $('vp-nr-cancel').addEventListener('click', function () { $('vp-nr-dlg').hidden = true; });
  qsa('[data-nr-pick]').forEach(function (b) { b.addEventListener('click', function () { $('vp-nr-why').value = b.getAttribute('data-nr-pick'); $('vp-nr-why').focus(); }); });
  $('vp-nr-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var why = $('vp-nr-why').value.trim();
    if (!why) { $('vp-nr-msg').textContent = 'A reason is required.'; $('vp-nr-why').setAttribute('aria-invalid', 'true'); $('vp-nr-why').focus(); return; }
    $('vp-nr-why').removeAttribute('aria-invalid');
    $('vp-nr-dlg').hidden = true;
    ensureIn().then(function () { setNotReady(myRoomId(), true, why); }).catch(function () {});
  });
  }
  // Every press marks READY (again); the latest press is the one kept.
  // READY is a toggle (owner, 2026-12-15): on, and press again for off.
  if ($('vp-ready')) $('vp-ready').addEventListener('click', function () {
    var room = myRoomId(); if (!room) return;
    // Off only when READY is what the room shows; otherwise READY on, asking first if anyone is still listed.
    var r = rooms.filter(function (x) { return x.room === room; })[0], shown = !!(r && roomReady(r, roomOccupants()[room]));
    ensureIn().then(function () { if (shown) setReady(room, false); else readyAsk(room); }).catch(function () {});
  });
  function roomSet(room, change) {
    var r = rooms.filter(function (x) { return x.room === room; })[0]; if (!r) return;
    var before = Object.assign({}, r);
    Object.assign(r, change); roomsTouched(); renderRooms();   // show it at once
    roomsSend('rooms.set', Object.assign({ date: el.date.value, slot: el.slot.value, room: room }, change)).then(function (res) {
      roomsTouched();
      if (res.rooms) { rooms = res.rooms; renderRooms(); }
    }).catch(function (err) { Object.assign(r, before); renderRooms(); say($('vp-checkin-status'), err.message, 'error'); });
  }
  if ($('vp-rooms')) $('vp-rooms').addEventListener('click', function (e) {
    var un = e.target.closest('[data-room-unready]');
    if (un) { setReady(un.getAttribute('data-room-unready'), false); return; }
    var nrc = e.target.closest('[data-room-nrclear]');
    if (nrc) { setNotReady(nrc.getAttribute('data-room-nrclear'), false, ''); return; }
    var menuBtn = e.target.closest('[data-room-menu]');
    if (menuBtn) { roomMenu(menuBtn); return; }
    var b = e.target.closest('[data-room]'); if (!b) return;
    // Opening and closing a room is Super Admin and up; Admin opens and closes Room 0 only (owner, 2026-12-15).
    if (!roomBoss()) {
      if (can('rooms.status') && b.getAttribute('data-room') !== 'R0') say($('vp-checkin-status'), 'Only a Super Admin or Overlord opens or closes ' + b.getAttribute('data-room') + '. Use ▾ to change the status of an open room.', 'error');
      if (!(can('rooms.status') && b.getAttribute('data-room') === 'R0')) return;
    }
    $('vp-rooms-menu').hidden = true;
    var room = b.getAttribute('data-room'), r = rooms.filter(function (x) { return x.room === room; })[0];
    var occupied = (roomOccupants()[room] || []).length;
    // No task, no light: tapping a room without a task opens its task list instead.
    if (room !== 'WR' && !r.task) { roomMenu(b.parentNode.querySelector('[data-room-menu]')); return; }
    if (occupied && r.on) { say($('vp-checkin-status'), room + ' has an applicant in it. Move them first, from ▾ or Setup.', 'error'); return; }
    roomSet(room, { on: !r.on });
  });
  function roomMenu(btn) {
    var room = btn.getAttribute('data-room-menu'), r = rooms.filter(function (x) { return x.room === room; })[0], m = $('vp-rooms-menu');
    if (room === 'WR') { wrMenu(btn, r, m); return; }
    // Admin (2026-12-15): every status of Room 0, and the status of any other room that is already open.
    var boss = roomBoss(), adm = !boss && can('rooms.status') && (room === 'R0' || !!r.on);
    var admin = boss || adm, people = canMoveHere() ? roomOccupants()[room] || [] : [];   // whoever may MOVE takes someone out
    var opt = function (task, label, ok) {
      return '<button type="button" role="menuitemradio" aria-checked="' + (r.task === task) + '" data-room-task="' + esc(task) + '"' + (ok ? '' : ' disabled title="Only a Super Admin or Overlord closes this room"') + '>' +
        (r.task === task ? '✓ ' : '') + label + '</button>';
    };
    var help = can('room.help') ? '<button type="button" role="menuitem" class="vp-menu-help" data-room-menu-help="' + (r.help ? '' : '1') + '">' +
      (r.help ? 'Clear HELP NEEDED (' + esc(r.helpBy || '') + ')' : '🚨 HELP NEEDED in ' + room) + '</button>' : '';
    // Team Lead and up mark any room READY (owner, 2026-12-21); it asks first if anyone is still listed there.
    var readyItem = can('lead') && !roomReady(r, roomOccupants()[room]) ? '<button type="button" role="menuitem" data-room-menu-ready>Mark ' + room + ' READY</button>' : '';
    m.innerHTML = '<p class="vp-rooms-menu__h">' + room + '</p>' + help + readyItem +
      (admin ? opt('', 'No task', boss || room === 'R0') + opt('Observation', 'Observation', admin) + opt('Setup', 'Setup', true) +
        opt('Tech Support', 'Tech Support', true) + opt('Testing', 'Testing', true) + opt('Reserved', 'Reserved', true) + (boss ? opt('Available', 'Available', true) : '') : '') +
      (r.ready && boss ? '<button type="button" role="menuitem" data-room-menu-unready>Turn off READY</button>' : '') +
      (r.notReady && boss ? '<button type="button" role="menuitem" data-room-menu-nrclear>Clear NOT READY (' + esc(r.notReadyWhy || '') + ')</button>' : '') +
      people.map(function (b) {
        var s = suLatest(b), nm = (s && suName(s.data)) || b.name;
        return '<button type="button" role="menuitem" data-room-out="' + esc(b.id) + '">Take ' + esc(nm) + ' out of ' + room + '</button>';
      }).join('');
    m.setAttribute('data-for', room);
    var rect = btn.getBoundingClientRect();
    m.style.left = Math.min(rect.left + window.scrollX, window.scrollX + document.documentElement.clientWidth - 230) + 'px';
    m.style.top = (rect.bottom + window.scrollY + 4) + 'px';
    m.hidden = false;
    var first = m.querySelector('button:not([disabled])'); if (first) first.focus();
  }
  /*
   * The Waiting Room's menu (owner, 2026-12-19): Available, Close, and EVICT for each applicant waiting.
   * Room tasks, HELP NEEDED and "Take out" belong to the other rooms. Opening and closing WR is a Super
   * Admin or Overlord's (the server's rule); EVICT is Admin and up, after the usual confirmation.
   */
  function wrMenu(btn, r, m) {
    var boss = roomBoss(), on = !!(r && r.on), ev = can('evict') ? roomOccupants().WR || [] : [];
    var item = function (val, label, chk) {
      return '<button type="button" role="menuitemradio" aria-checked="' + chk + '" data-room-wr="' + val + '"' +
        (boss ? '' : ' disabled title="Only a Super Admin or Overlord ' + (val === 'on' ? 'opens' : 'closes') + ' the waiting room"') + '>' + (chk ? '✓ ' : '') + label + '</button>';
    };
    m.innerHTML = '<p class="vp-rooms-menu__h">WR</p>' + item('on', 'Available', on) + item('off', 'Close', !on) +
      ev.map(function (b) {
        var s = suLatest(b), nm = (s && suName(s.data)) || b.name;
        return '<button type="button" role="menuitem" class="vp-menu-evict" data-room-evict="' + esc(b.id) + '">EVICT ' + esc(nm) + '</button>';
      }).join('');
    m.setAttribute('data-for', 'WR');
    var rect = btn.getBoundingClientRect();
    m.style.left = Math.max(window.scrollX + 4, Math.min(rect.left + window.scrollX, window.scrollX + document.documentElement.clientWidth - 230)) + 'px';
    m.style.top = (rect.bottom + window.scrollY + 4) + 'px';
    m.hidden = false;
    var first = m.querySelector('button:not([disabled])'); if (first) first.focus();
  }
  if ($('vp-rooms-menu')) $('vp-rooms-menu').addEventListener('click', function (e) {
    var m = $('vp-rooms-menu'), room = m.getAttribute('data-for');
    var wr = e.target.closest('[data-room-wr]');
    if (wr && !wr.disabled) { roomSet('WR', { on: wr.getAttribute('data-room-wr') === 'on' }); m.hidden = true; return; }
    var evb = e.target.closest('[data-room-evict]');
    if (evb) {
      var eb = bookings.filter(function (x) { return x.id === evb.getAttribute('data-room-evict'); })[0]; m.hidden = true;
      if (eb) evictAsk(eb, $('vp-checkin-status'));
      return;
    }
    var t = e.target.closest('[data-room-task]');
    if (t && !t.disabled) {
      var task = t.getAttribute('data-room-task');
      roomSet(room, room === 'WR' ? { task: task } : { task: task, on: !!task });   // No task = off
      m.hidden = true; return;
    }
    if (e.target.closest('[data-room-menu-unready]')) { setReady(room, false); m.hidden = true; return; }
    if (e.target.closest('[data-room-menu-ready]')) { m.hidden = true; readyAsk(room); return; }
    if (e.target.closest('[data-room-menu-nrclear]')) { setNotReady(room, false, ''); m.hidden = true; return; }
    var hm = e.target.closest('[data-room-menu-help]');
    if (hm) { setHelp(room, !!hm.getAttribute('data-room-menu-help')); m.hidden = true; return; }
    var o = e.target.closest('[data-room-out]');
    if (o) {
      var b = bookings.filter(function (x) { return x.id === o.getAttribute('data-room-out'); })[0]; m.hidden = true; if (!b) return;
      b.where = { room: '', at: new Date().toISOString() }; roomsTouched(); renderRooms();
      roomsSend('rooms.move', { date: b.date, slot: b.session, bookingId: b.id, applicant: b.name, room: '' }).then(function () { roomsTouched(); return loadSchedule(); })
        .catch(function (err) { say($('vp-checkin-status'), err.message, 'error'); loadSchedule(); });
    }
  });
  document.addEventListener('click', function (e) {
    if ($('vp-rooms-menu') && !$('vp-rooms-menu').hidden && !e.target.closest('#vp-rooms-menu') && !e.target.closest('#vp-rooms')) $('vp-rooms-menu').hidden = true;
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && $('vp-rooms-menu')) $('vp-rooms-menu').hidden = true; });

  /**
   * The session a result is filed and posted under: the applicant's own, from their booked
   * time, so the bot's post matches Session Applicants (owner, 2026-12-11). A walk-in has
   * no booking and takes the Session in My Session. The Apps Script decides the same way.
   */
  function resultSlot() { return ws.scheduled ? sessionFor(new Date(ws.scheduled)) : el.slot.value; }

  /* ================================================ Session Alarm */
  // Session Alarm (owner, 2026-12-11; join bell at 30 min, 11:36 AM), per computer: 45 minutes before an exam session
  // starts, a loud alarm and the spoken announcement "PARC Exam Session starting soon",
  // played twice (2026-12-15; it used to repeat for up to 2 minutes); at the session join time, 30 minutes
  // before the start, a bell. The start is the first booked exam in the session, as on
  // the scheduler. A VE whose function includes ZOOM always has it on and cannot silence it.
  var SA_WARN = 45, SA_JOIN = 30, saActive = null, saNext = 0, SA_LOW = 0.05, SA_PLAYS = 2;
  var HAS_SA = !!$('vp-sa-toggle');   // the page in service before 2026-12-11 has no Session Alarm
  function saZoom() { return funcList(myExamFunc()).indexOf('ZOOM') >= 0 || funcList(myPick ? myPick.get() : '').indexOf('ZOOM') >= 0; }
  function saOn() { return !!(HAS_SA && me && (settings.saOn || saZoom())); }
  function saRender() {
    var on = saOn(), z = saZoom(), b = $('vp-sa-toggle');
    if (!b) return;
    b.textContent = on ? 'Session Alarm On' : 'Session Alarm Off';
    setToggle(b, on); b.classList.toggle('is-on', on);
    b.disabled = z;
    b.title = z ? 'ZOOM: the Session Alarm stays on' : 'Loud alarm ' + SA_WARN + ' minutes before an exam session starts, and a bell at the join time';
    quietRender();   // Silence Alarms is its own switch now (2026-12-19)
  }
  /** Today's sessions that have exams booked: session code -> first exam time. */
  function saSessions() {
    var today = centralDate(new Date(nowMs())), out = {};
    bookings.forEach(function (b) {
      if (b.date !== today || /Rescheduled|Cancel/i.test(b.status || '')) return;
      var t = new Date(b.start).getTime();
      if (!out[b.session] || t < out[b.session]) out[b.session] = t;
    });
    return out;
  }
  function saTick() {
    if (!me || !HAS_SA) return;
    saRender();
    if (!saOn()) { if (saActive) saStop(); return; }
    var now = nowMs(), ss = saSessions();
    Object.keys(ss).forEach(function (slot) {
      var start = ss[slot];
      [['warn', start - SA_WARN * 60000], ['join', start - SA_JOIN * 60000]].forEach(function (step) {
        var key = centralDate(new Date(start)) + '|' + slot + '|' + step[0];
        ws.saFired = ws.saFired || {};
        if (ws.saFired[key] || now < step[1]) return;
        ws.saFired[key] = Date.now(); saveWs();
        if (now - step[1] > 120000) return;            // long past when the page was opened: stay quiet
        saStart(step[0], slot, start);
      });
    });
    if (saActive) {
      if (Date.now() > saActive.until) saStop();
      // The 45-minute alarm sounds and announces, then repeats once: two times, then it stops (owner, 2026-12-15).
      else if (saActive.kind === 'warn' && Date.now() >= saNext && (saActive.plays || 0) < SA_PLAYS) {
        saActive.plays = (saActive.plays || 0) + 1; saPlay('warn'); saNext = Date.now() + 9000;
        if (saActive.plays >= SA_PLAYS) saActive.until = Date.now() + 9000;   // let the second announcement finish
      }
    }
  }
  function saStart(kind, slot, start) {
    saActive = { kind: kind, slot: slot, start: start, until: Date.now() + (kind === 'warn' ? 120000 : 15000) };
    saNext = 0;
    var box = $('vp-sa-alert');
    box.innerHTML = '<p><strong>' + (kind === 'warn' ? 'PARC Exam Session starting soon' : 'Time to join') + ':</strong> ' + esc(sessionLabel(slot)) +
      ' starts at ' + esc(centralClock(new Date(start).toISOString())) + ' CT' + (kind === 'join' ? ' (join now)' : ' (join at ' + esc(centralClock(new Date(start - SA_JOIN * 60000).toISOString())) + ' CT)') +
      ' <button type="button" class="btn" data-sa-silence>' + (saZoom() ? 'Lower Alarm' : 'Silence Alarms') + '</button></p>';
    box.hidden = false;
    logEvent('alarm', kind === 'warn' ? 'Session Alarm: starting soon' : 'Session Alarm: join bell', sessionLabel(slot) + ' · ' + centralClock(new Date(start).toISOString()));
    if (kind === 'join') saPlay('join');
    saRender();
  }
  function saStop() {
    saActive = null; if ($('vp-sa-alert')) $('vp-sa-alert').hidden = true; tkHush();
    try { window.speechSynthesis && window.speechSynthesis.cancel(); } catch (e) {}
    saRender();
  }
  /** warn: loud two-tone alarm, then the spoken announcement. join: a bell, three strikes. test: one strike. */
  function saPlay(kind) {
    if (quiet()) return;
    if (!tkAudio || tkAudio.state !== 'running') { $('vp-tk-unlock2').hidden = false; return; }
    var a = tkAudio, t0 = a.currentTime, low = !!(saActive && saActive.low);
    if (kind === 'warn') {
      var g = a.createGain(), o = a.createOscillator(), lv = low ? SA_LOW : 0.6;
      o.type = 'square'; g.gain.value = 0.0001; o.connect(g); g.connect(a.destination);
      for (var i = 0; i < 12; i++) { o.frequency.setValueAtTime(i % 2 ? 700 : 1050, t0 + i * 0.25); g.gain.setValueAtTime(lv, t0 + i * 0.25); }
      g.gain.setValueAtTime(0.0001, t0 + 3);
      o.start(t0); o.stop(t0 + 3.05);
      tkPlaying['session'] = o;
      setTimeout(function () {
        if (!saActive || quiet()) return;
        try {
          var u = new SpeechSynthesisUtterance('PARC Exam Session starting soon');
          u.rate = 0.95; u.volume = saActive.low ? 0.15 : 1; window.speechSynthesis.speak(u);
        } catch (e) {}
      }, 3200);
    } else {
      (kind === 'test' ? [0] : [0, 1.4, 2.8]).forEach(function (d) {
        [880, 1760, 2640].forEach(function (f, k) {
          var g = a.createGain(), o = a.createOscillator(), lv = low ? SA_LOW : 0.5;
          o.type = 'sine'; o.frequency.value = f; o.connect(g); g.connect(a.destination);
          g.gain.setValueAtTime(k ? lv * 0.3 / k : lv, t0 + d); g.gain.exponentialRampToValueAtTime(0.0001, t0 + d + (kind === 'test' ? 0.9 : 1.3));
          o.start(t0 + d); o.stop(t0 + d + (kind === 'test' ? 0.95 : 1.35));
          if (!k) tkPlaying['bell' + d] = o;
        });
      });
    }
  }
  if (HAS_SA) $('vp-sa-toggle').addEventListener('click', function () {
    if (saZoom()) return;
    settings.saOn = !settings.saOn; store.set(LS, 'vp-settings', settings);
    if (settings.saOn) { tkUnlock(); saPlay('test'); loadSchedule(); }   // one bell strike, so they know it works
    else saStop();
    logEvent('alarm', settings.saOn ? 'Session Alarm on' : 'Session Alarm off', '');
    saRender();
  });
  /** Silence stops it; for a ZOOM VE it only turns the same sound down to its lowest level. */
  function saSilence() {
    if (!saActive) return;
    if (saZoom()) {
      saActive.low = true; tkHush();
      try { window.speechSynthesis && window.speechSynthesis.cancel(); } catch (e) {}
      logEvent('alarm', 'Lowered the Session Alarm (ZOOM)', sessionLabel(saActive.slot));
      saRender(); return;
    }
    logEvent('alarm', 'Silenced the Session Alarm', sessionLabel(saActive.slot));
    saStop();
  }
  document.addEventListener('click', function (e) { if (e.target.closest('[data-sa-silence]')) saSilence(); });

  /* ================================================ Silence Alarms */
  // Owner, 2026-12-19: "We need to be able to silence alarms." One switch, for every role: it stops
  // whatever is sounding on this computer and keeps every alarm silent, the Observation siren and a
  // ZOOM VE's Session Alarm included, until it is pressed again. The flashing and the banners stay.
  // It is kept per computer, and is on the lock screen too, where the alarms keep going.
  function quiet() { return !!settings.quiet; }
  function quietRender() {
    [$('vp-sa-silence'), $('vp-lock-quiet')].forEach(function (b) {
      if (!b) return;
      b.disabled = false;
      setToggle(b, quiet());
      b.classList.add('vp-quiet');
      b.textContent = quiet() ? 'Alarms Silenced' : 'Silence Alarms';
      b.title = quiet() ? 'Every alarm on this computer is silent; the flashing stays. Press to turn the sound back on.'
        : 'Stop every alarm sounding on this computer, and keep them silent until this is pressed again';
    });
  }
  function quietToggle() {
    settings.quiet = !settings.quiet; saveSettings(['quiet']);
    if (settings.quiet) {
      tkHush();
      try { window.speechSynthesis && window.speechSynthesis.cancel(); } catch (e) {}
      if (saActive) saStop();
    }
    quietRender();
    logEvent('alarm', settings.quiet ? 'Silenced every alarm on this computer' : 'Turned the alarm sounds back on', '');
  }
  if ($('vp-lock') && !$('vp-lock-quiet')) {
    var lockRow = $('vp-lock').querySelector('.dash-row');
    if (lockRow) { var lq = document.createElement('button'); lq.type = 'button'; lq.className = 'btn vp-quiet'; lq.id = 'vp-lock-quiet'; lockRow.appendChild(lq); }
  }
  if ($('vp-sa-silence')) $('vp-sa-silence').addEventListener('click', quietToggle);
  if ($('vp-lock-quiet')) $('vp-lock-quiet').addEventListener('click', quietToggle);
  quietRender();

  /** Under Save + Copy: which Telegram circle the result goes to. */
  function renderPostTo() {
    var n = $('vp-postto'); if (!n) return;
    var slot = resultSlot();
    n.innerHTML = 'Result posts to <strong>' + esc(slot) + ' · ' + esc(resultCircle(slot)) + '</strong>';
  }
  renderPostTo();

  if (HAS_SETUP) {
  $('vp-su-clear').addEventListener('click', suClose);
  // Copy a Zoom label.
  $('vp-su-form').addEventListener('click', function (e) {
    var c = e.target.closest('[data-zl-copy]'); if (!c) return;
    var box = $(c.getAttribute('data-zl-copy')), txt = box.value;
    var ok = function () { c.textContent = 'Copied'; setTimeout(function () { c.textContent = 'Copy'; }, 1500); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt).then(ok, fallback); else fallback();
    function fallback() { box.select(); try { document.execCommand('copy'); ok(); } catch (err) {} }
  });
  if ($('vp-zl-1')) $('vp-su-form').addEventListener('change', zoomLabels);
  // The full name, ready to paste into ExamTools or a message.
  if ($('vp-su-copy')) $('vp-su-copy').addEventListener('click', function () {
    var name = $('vp-su-name').textContent.trim(), btn = $('vp-su-copy');
    var done = function () { btn.textContent = 'Copied'; setTimeout(function () { btn.textContent = 'Copy'; }, 1500); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(name).then(done, function () { selectName(); });
    else selectName();
    function selectName() {
      var r = document.createRange(); r.selectNodeContents($('vp-su-name'));
      var sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r);
      try { document.execCommand('copy'); done(); } catch (e) {}
    }
  });
  $('vp-su-form').addEventListener('input', function (e) {
    suDirty = true;
    if (e.target.id === 'vp-su-handiham') return;
    suWas();
  });
  $('vp-su-sq').addEventListener('change', function () { $('vp-su-sqother').hidden = $('vp-su-sq').value !== 'OTHER'; if (!$('vp-su-sqother').hidden) $('vp-su-sqother').focus(); });
  $('vp-su-vec').addEventListener('change', function () { $('vp-su-vecother').hidden = $('vp-su-vec').value !== 'Other'; });
  if ($('vp-su-trouble')) $('vp-su-trouble').addEventListener('change', function () {
    var on = !!$('vp-su-trouble').value;
    $('vp-su-troublenote').disabled = !on;
    if (on) $('vp-su-troublenote').focus(); else $('vp-su-troublenote').value = '';
  });
  // Choosing a Room sets Mode to that room's task on the Room Status Bar (owner, 2026-12-17):
  // R0 set to "R0 - Setup" gives Setup, R3 set to "R3 - Testing" gives Testing, WR gives Waiting.
  // Mode can still be changed by hand afterwards. A room with no task clears Mode to Select.
  $('vp-su-aroom').addEventListener('change', function () {
    var room = $('vp-su-aroom').value, ph = $('vp-su-aphase');
    if (room === 'WR') { ph.value = 'Waiting'; return; }
    var r = (rooms || []).filter(function (x) { return x.room === room; })[0];
    var task = r && r.task ? r.task : '';
    ph.value = task && [].some.call(ph.options, function (o) { return o.value === task; }) ? task : '';
  });
  $('vp-su-handiham').addEventListener('change', function () {
    $('vp-su-handi').disabled = !$('vp-su-handiham').checked;
    if ($('vp-su-handiham').checked) $('vp-su-handi').focus(); else $('vp-su-handi').value = '';
  });
  $('vp-su-form').addEventListener('change', function () { suDirty = true; });
  $('vp-su-form').addEventListener('submit', function (e) { e.preventDefault(); suSend('set'); });
  if ($('vp-su-lock')) $('vp-su-lock').addEventListener('click', function () { suSend('lock'); });
  if ($('vp-su-unlock')) $('vp-su-unlock').addEventListener('click', function () { suSend('unlock'); });
  /** The lock on the applicant in the Setup pane: buttons and the line beside them. */
  function suLockRender(b) {
    var su = b && suLatest(b), lk = su && su.lock, info = $('vp-su-lockinfo');
    var mine = !lk || lockYields(lk);
    $('vp-su-lock').hidden = !can('setup.lock') || (lk && !mine);
    $('vp-su-lock').textContent = lk ? '🔒 LOCK SET (keep locked)' : '🔒 LOCK SET';
    $('vp-su-unlock').hidden = !lk || !mine || !can('setup.lock');
    $('vp-su-set').disabled = !!(lk && !mine);
    info.hidden = !lk;
    info.textContent = lk ? '🔒 Locked by ' + (lk.name || lk.by) + ' (' + lk.by + ', ' + lk.role + ')' + (lk.at ? ' at ' + centralClock(lk.at) : '') + (mine ? '' : ': you cannot change it') : '';
    info.classList.toggle('is-blocked', !!(lk && !mine));
  }
  function suSend(mode) {
    var b = suOpen; if (!b) return;
    var d = suData(), st = $('vp-su-status');
    if ($('vp-su-sq').value === 'OTHER' && !d.sq) { $('vp-su-sqother').focus(); say(st, 'Enter where they heard of PARC, or choose another SQ.', 'error'); return; }
    if (d.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(d.email)) { $('vp-su-email').focus(); say(st, 'That email address does not look right.', 'error'); return; }
    if (d.age && !/^\d{1,3}$/.test(d.age)) { $('vp-su-age').focus(); say(st, 'Age must be a number.', 'error'); return; }
    if (!d.first && !d.last) { $('vp-su-first').focus(); say(st, 'The name cannot be empty.', 'error'); return; }
    if (d.callsign && !/^[A-Z0-9]{3,8}$/.test(d.callsign)) { $('vp-su-callsign').focus(); say(st, 'A callsign is 3 to 8 letters and numbers.', 'error'); return; }
    var btn = $('vp-su-set'); btn.disabled = true; say(st, mode === 'lock' ? 'Setting and locking…' : mode === 'unlock' ? 'Unlocking…' : 'Setting…');
    roomsSend('setup.set', { bookingId: b.id, date: b.date, slot: b.session, applicant: suName(d), data: d, mode: mode }).then(function () {
      btn.disabled = false; roomsTouched();
      say(st, mode === 'lock' ? 'SET and locked.' : mode === 'unlock' ? 'Unlocked.' : 'SET.', 'ok');
      return loadSchedule();
    }).then(function () {
      var nb = bookings.filter(function (x) { return x.id === b.id; })[0];
      if (nb) { suOpen = nb; suFill(nb); suWas(); if (typeof suLockRender === 'function') suLockRender(nb); }
      // The VE who has this applicant loaded picks the changes up on their next Load.
      if (ws.bookingId === b.id && nb) { var su = suLatest(nb); ws.meta.setup = su; saveWs(); renderInfo(); }
    }).catch(function (err) {
      btn.disabled = false; say(st, err.message, 'error');
      // A lock held by a higher role: say so in a pop-up, with who holds it.
      if (err.code === 'locked') ask('Locked', '<p>' + esc(err.message) + '</p>', 'OK', true);
    });
  }
  $('vp-sched-list').addEventListener('click', function (e) {
    var btn = e.target.closest('[data-setup]'); if (!btn) return;
    var b = bookings.filter(function (x) { return x.id === btn.getAttribute('data-setup'); })[0]; if (!b) return;
    if (suOpen && suOpen.id === b.id) { if (!olStill()) $('vp-setup').scrollIntoView({ block: 'nearest', behavior: 'smooth' }); return; }
    suPick(b);
  });
  }

  /* VE Manifest of a session: everyone checked in, with room and function (owner, 2026-12-12).
     Every applicant in the session has these VEs. */
  /* Applicant status beside SQ and Age (owner, 2026-12-13): any status set in Setup other than the
     default Scheduled shows as a solid red tag: CANCELLED, RESCHEDULED, NO SHOW… */
  function astatusOf(b) { var su = b && suLatest(b); return su && su.data.astatus && su.data.astatus !== 'Scheduled' ? su.data.astatus : ''; }
  /* ---- CORRECT EXAM (owner, 2026-12-15): pick a record by its id, change time and/or score, give a reason. ---- */
  var cx = null;
  function openCorrect(b, nm) {
    cx = { b: b, nm: nm, recs: [], pick: null };
    $('vp-cx-h').textContent = 'Correct exam: ' + nm;
    $('vp-cx-list').innerHTML = '<p class="vp-empty">Loading the exam records…</p>';
    $('vp-cx-edit').hidden = true; $('vp-cx-go').disabled = true; $('vp-cx-msg').textContent = '';
    $('vp-cx-dlg').hidden = false;
    call('exam.records', { bookingId: b.id }).then(function (res) {
      cx.recs = res.records || [];
      $('vp-cx-list').innerHTML = cx.recs.length ? cx.recs.map(function (r) {
        return '<label class="vp-ld__opt' + (r.mayCorrect ? '' : ' is-no') + '"><input type="radio" name="vp-cx-rec" value="' + esc(r.id) + '"' + (r.mayCorrect ? '' : ' disabled') + '> ' +
          '<strong>Exam ' + r.n + ' · ' + esc(r.exam) + '</strong> ' + (r.secs != null ? fmtDur(r.secs) : '—') + ' · ' + (r.score != null ? r.score + '/' + r.out : '—') + ' · VE ' + esc(r.ve) +
          (r.corrections.length ? '<span class="vp-ld__why">Corrected ' + r.corrections.length + '×: ' + r.corrections.map(function (c) {
            return fmtDur(+c.oldElapsed || 0) + ' ' + c.oldScore + ' → ' + fmtDur(+c.newElapsed || 0) + ' ' + c.newScore + ' by ' + c.by + ' (' + c.reason + ')'; }).join('; ') + '</span>' : '') +
          (r.mayCorrect ? '' : '<span class="vp-ld__why">Only ' + esc(r.ve) + ' or a Team Lead and up may correct it.</span>') + '</label>';
      }).join('') : '<p class="vp-empty">No finished exam on file for this applicant.</p>';
    }).catch(function (err) { $('vp-cx-list').innerHTML = '<p class="dash-status is-error">' + esc(err.message) + '</p>'; });
  }
  if ($('vp-cx-list')) $('vp-cx-list').addEventListener('change', function () {
    var id = (document.querySelector('input[name="vp-cx-rec"]:checked') || {}).value, r = cx.recs.filter(function (x) { return x.id === id; })[0];
    cx.pick = r || null; $('vp-cx-edit').hidden = !r; $('vp-cx-go').disabled = !r;
    if (r) { $('vp-cx-time').value = r.secs != null ? fmtDur(r.secs) : ''; $('vp-cx-score').value = r.score != null ? r.score : ''; $('vp-cx-out').textContent = '/ ' + r.out; $('vp-cx-why').value = ''; }
  });
  // The VE who submitted an exam corrects it from Exam Details (the server checks who may).
  document.addEventListener('click', function (e) {
    if (!e.target.closest('[data-cx-own]')) return;
    var b = bookings.filter(function (x) { return x.id === ws.bookingId; })[0]; if (b) openCorrect(b, el.applicant.value.trim() || b.name);
  });
  if ($('vp-cx-cancel')) $('vp-cx-cancel').addEventListener('click', function () { $('vp-cx-dlg').hidden = true; cx = null; });
  function hmsToSec(t) {
    var m = /^\s*(?:(\d{1,2}):)?(\d{1,3}):([0-5]\d)\s*$/.exec(String(t || ''));
    return m ? (+(m[1] || 0)) * 3600 + +m[2] * 60 + +m[3] : null;
  }
  if ($('vp-cx-form')) $('vp-cx-form').addEventListener('submit', function (e) {
    e.preventDefault();
    if (!cx || !cx.pick) return;
    var secs = hmsToSec($('vp-cx-time').value), sc = $('vp-cx-score').value.trim(), why = $('vp-cx-why').value.trim(), msg = $('vp-cx-msg');
    if (secs == null) { msg.textContent = 'Enter the time as m:ss or h:mm:ss.'; return; }
    if (sc !== '' && !/^\d{1,2}$/.test(sc)) { msg.textContent = 'The score is a number.'; return; }
    if (why.length < 5) { msg.textContent = 'Write the reason for the correction.'; return; }
    var c = cx; $('vp-cx-dlg').hidden = true; cx = null;
    call('exam.correct', { id: c.pick.id, elapsed: secs, score: sc === '' ? null : +sc, reason: why, applicant: c.nm }).then(function (res) {
      say($('vp-sched-status') || el.status, 'Corrected exam ' + c.pick.n + ' for ' + c.nm + '.' + (res.posted ? ' ' + res.posted : ''), 'ok');
      if (ws.bookingId === c.b.id) { ws.times = (ws.times || []).map(function (t) { return t.id === c.pick.id ? Object.assign({}, t, { secs: secs, score: sc === '' ? t.score : +sc }) : t; }); saveWs(); renderTimes(); }
      return loadSchedule();
    }).catch(function (err) { say($('vp-sched-status') || el.status, err.message, 'error'); });
  });

  /* ---- DISPOSITION (owner, 2026-12-15): close the active session without an exam. ---- */
  var dp = null;
  function openDispo(b, nm) {
    dp = { b: b, nm: nm };
    $('vp-dp-h').textContent = 'Disposition: ' + nm;
    qsa('input[name="vp-dp-why"]').forEach(function (r) { r.checked = false; });
    $('vp-dp-explain').value = ''; $('vp-dp-msg').textContent = ''; $('vp-dp-req').textContent = '(optional)';
    $('vp-dp-dlg').hidden = false;
  }
  if ($('vp-dp-form')) $('vp-dp-form').addEventListener('change', function () {
    var v = (document.querySelector('input[name="vp-dp-why"]:checked') || {}).value;
    $('vp-dp-req').textContent = v === 'Other' ? '(required)' : '(optional)';
  });
  if ($('vp-dp-cancel')) $('vp-dp-cancel').addEventListener('click', function () { $('vp-dp-dlg').hidden = true; dp = null; });
  if ($('vp-dp-form')) $('vp-dp-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var v = (document.querySelector('input[name="vp-dp-why"]:checked') || {}).value, ex = $('vp-dp-explain').value.trim(), msg = $('vp-dp-msg');
    if (!v) { msg.textContent = 'Choose a reason.'; return; }
    if (v === 'Other' && ex.length < 5) { msg.textContent = 'Write what happened.'; $('vp-dp-explain').focus(); return; }
    var d = dp; $('vp-dp-dlg').hidden = true; dp = null;
    call('applicant.dispose', { bookingId: d.b.id, applicant: d.nm, date: d.b.date, slot: d.b.session, disposition: v, explain: ex }).then(function () {
      say($('vp-sched-status') || el.status, d.nm + ': ' + v + '. Their active session is closed; no exam was recorded.', 'ok');
      roomsTouched(); return loadSchedule();
    }).catch(function (err) { say($('vp-sched-status') || el.status, err.message, 'error'); });
  });
  /* Dispositions list: review closed applicants after they leave the active dashboard. */
  if ($('vp-sched-dispos')) $('vp-sched-dispos').addEventListener('click', function () {
    var range = weekOpen ? weekOf(el.date.value) : [el.date.value, el.date.value];
    $('vp-dl-body').innerHTML = '<p class="vp-empty">Loading…</p>'; $('vp-dl-dlg').hidden = false;
    call('dispositions.list', { from: range[0], to: range[1] }).then(function (res) {
      var l = (res.list || []).slice().reverse();
      $('vp-dl-body').innerHTML = l.length ? '<table class="vp-manifest__t"><thead><tr><th>When</th><th>Applicant</th><th>Session</th><th>Disposition</th><th>By</th></tr></thead><tbody>' +
        l.map(function (x) { return '<tr><td class="mono">' + esc(x.date) + ' ' + esc(centralClock(x.at)) + '</td><td>' + esc(x.applicant) + '</td><td>' + esc(x.slot) + '</td><td><strong>' + esc(x.disposition) + '</strong>' +
          (x.explain ? '<span class="vp-ld__why">' + esc(x.explain) + '</span>' : '') + '</td><td>' + esc(x.by) + (x.role ? ' (' + esc(x.role) + ')' : '') + '</td></tr>'; }).join('') +
        '</tbody></table>' : '<p class="vp-empty">No dispositions in these dates.</p>';
    }).catch(function (err) { $('vp-dl-body').innerHTML = '<p class="dash-status is-error">' + esc(err.message) + '</p>'; });
  });
  if ($('vp-dl-close')) $('vp-dl-close').addEventListener('click', function () { $('vp-dl-dlg').hidden = true; });

  /* ---- MOVE (owner, 2026-12-15): the only way an applicant changes room. ---- */
  function canMoveHere() {
    if (can('move')) return true;
    return funcList(myPick ? myPick.get() : '').some(function (f) { return f === 'ZOOM' || f === 'ADMN' || f === 'ASET'; }) && checkedIn();
  }
  function moveRender() {
    var b = $('vp-su-move'); if (!b) return;
    if ($('vp-su-evict')) $('vp-su-evict').hidden = !can('evict');
    var ok = canMoveHere();
    b.hidden = !ok;
    $('vp-su-movehint').textContent = ok ? 'Room and Mode change only with MOVE.' : 'Room and Mode change only with MOVE (Admin and up, or VE task ZOOM, ADMN or ASET).';
  }
  if ($('vp-su-move')) $('vp-su-move').addEventListener('click', function () {
    var b = suOpen; if (!b) return;
    var room = $('vp-su-aroom').value, mode = $('vp-su-aphase').value, st = $('vp-su-status');
    var su = suLatest(b), nm = (su && suName(su.data)) || b.name;
    // A room that is not open (owner, 2026-12-15): say so before moving anyone into it.
    var rr = room && mode !== 'Departed' ? rooms.filter(function (x) { return x.room === room; })[0] : null;
    var open = !rr || (room === 'WR' ? rr.on : rr.on && !!rr.task);
    if (!open && !b._moveAnyway) {
      ask(room + ' is not open', '<p><strong>' + esc(room) + '</strong> is not open' + (room === 'WR' ? ' (the Zoom waiting room is off)' : ' (it has no task set on the Room Status Bar)') +
        '. Move ' + esc(nm) + ' there anyway?</p>' + (roomBoss() ? '<p>You can open it with ▾ on the room first.</p>' : '<p>An Overlord or Super Admin opens rooms.</p>'), 'Move anyway').then(function (ok) {
        if (!ok) { say(st, room + ' is not open. ' + nm + ' was not moved.', 'error'); return; }
        b._moveAnyway = true; $('vp-su-move').click(); b._moveAnyway = false;
      });
      return;
    }
    /*
     * Instant (owner, 2026-12-19: "it should be basically instant"). The move shows on every pane of this
     * screen at once, as the server will store it (same rules as moveApplicant_), and the server confirms
     * behind it; refreshes keep this screen's rooms until it answers (roomsSend). Refused: the applicant
     * goes back where they were and the reason shows. The full refresh afterwards runs quietly: before,
     * a slow or busy refresh after a MOVE that had saved replaced "Moved" with an error, so it looked failed.
     */
    var undo = { where: b.where, setup: b.setup, ready: null }, at = new Date().toISOString();
    var dm = Object.assign({}, su ? su.data : {});
    if (room) dm.aroom = room; else delete dm.aroom;
    if (mode) dm.aphase = mode; else if (room === 'WR') dm.aphase = 'Waiting'; else delete dm.aphase;
    if (dm.aphase === 'Testing') { if (!dm.astatus || dm.astatus === 'Scheduled') dm.astatus = 'Testing'; } else if (dm.astatus === 'Testing') dm.astatus = 'Scheduled';
    b.setup = (b.setup || []).concat([{ data: dm, by: me.call, byName: me.name, at: at, lock: su ? su.lock : null, how: 'move' }]);
    b.where = { room: mode === 'Departed' ? '' : room || '', at: at };
    var into = room && mode !== 'Departed' ? rooms.filter(function (x) { return x.room === room; })[0] : null;
    if (into && into.ready) { undo.ready = { r: into, ready: into.ready, readyBy: into.readyBy }; into.ready = ''; into.readyBy = ''; }   // moving someone in ends READY
    var where = (mode === 'Departed' ? 'Departed' : room || 'no room') + (mode && mode !== 'Departed' ? ' · ' + mode : '');
    // Setup and the Room Status Bar first, so the screen answers the tap at once; the longer lists (Session
    // Applicants, the Tracker, My Room) redraw a moment later, after the browser has shown the first part.
    var paint = function () {
      try { renderRooms(); } catch (e) {}
      if (suOpen && suOpen.id === b.id) { suFill(b); suWas(); }
      setTimeout(function () { try { renderSchedule(); tkRender(); renderMyRoom(); } catch (e) {} }, 0);
    };
    paint(); say(st, 'Moved ' + nm + ' to ' + where + '.', 'ok');
    roomsSend('applicant.move', { bookingId: b.id, date: b.date, slot: b.session, applicant: nm, room: room, aphase: mode }).then(function (res) {
      if (res.rooms) { rooms = res.rooms; renderRooms(); }
      loadSchedule().catch(function () {});   // the next refresh brings it anyway
    }).catch(function (err) {
      b.where = undo.where; b.setup = undo.setup;
      if (undo.ready) { undo.ready.r.ready = undo.ready.ready; undo.ready.r.readyBy = undo.ready.readyBy; }
      paint(); say(st, nm + ' was not moved: ' + err.message, 'error');
    });
  });
  /** What each correction changed, by whom and why: the ✎ hover text (owner, 2026-12-15). */
  function corrText(t) {
    var l = t.corr || [];
    if (!l.length) return 'Corrected ' + (t.corrected || 1) + ' time(s); the full history is in Correct exam….';
    return l.map(function (c, i) {
      return (l.length > 1 ? (i + 1) + ') ' : '') + 'Was ' + (c.oldElapsed === '' || c.oldElapsed == null ? '—' : fmtDur(+c.oldElapsed)) + ' ' + (c.oldScore === '' || c.oldScore == null ? '—' : c.oldScore) +
        ' → now ' + (c.newElapsed === '' || c.newElapsed == null ? '—' : fmtDur(+c.newElapsed)) + ' ' + (c.newScore === '' || c.newScore == null ? '—' : c.newScore) +
        ', by ' + c.by + (c.role ? ' (' + c.role + ')' : '') + ' ' + dayLabel(centralDate(new Date(c.at))) + ' ' + centralClock(c.at) + ' CT. Reason: ' + c.reason;
    }).join('\n');
  }
  // Tapping ✎ (no hover on a phone) shows the same text.
  document.addEventListener('click', function (e) {
    var c = e.target.closest('[data-corr]'); if (!c) return;
    e.preventDefault(); e.stopPropagation();
    ask('Exam correction', '<p style="white-space:pre-line">' + esc(c.getAttribute('title')) + '</p>', 'OK', true);
  });
  /* ------------------------------------------------------------------
   * Special Functions (owner, 2026-12-15): every VE, at the bottom of the screen.
   * ------------------------------------------------------------------ */
  // The Zip It! picture (owner, 2026-12-15) is carried inside the encrypted page (window.PARC_ZIP_IMG),
  // never as a public file on the site. Without it the drawn ZIP IT! below stands in.
  var ZIP_IMG = window.PARC_ZIP_IMG || '';
  var ZIP_SVG = '<svg viewBox="0 0 320 200" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Zip it">' +
    '<rect x="10" y="10" width="300" height="180" rx="24" fill="#1d1d1d"/>' +
    '<rect x="30" y="88" width="260" height="24" rx="6" fill="#2b2b2b" stroke="#888" stroke-width="2"/>' +
    (function () { var t = ''; for (var i = 0; i < 24; i++) t += '<rect x="' + (36 + i * 10.6) + '" y="' + (i % 2 ? 92 : 100) + '" width="7" height="8" fill="#d8d8d8"/>'; return t; })() +
    '<rect x="140" y="80" width="40" height="40" rx="8" fill="#c9c9c9" stroke="#666" stroke-width="2"/>' +
    '<rect x="150" y="118" width="20" height="44" rx="8" fill="#c9c9c9" stroke="#666" stroke-width="2"/>' +
    '<text x="160" y="58" text-anchor="middle" font-family="Arial Black, Arial, sans-serif" font-size="40" fill="#E00000">ZIP IT!</text></svg>';
  function fxLayer() { var l = $('vp-fxlayer'); if (!l) return null; l.innerHTML = ''; l.hidden = false; return l; }
  function fxDone(l) { l.hidden = true; l.innerHTML = ''; }
  function zipIt() {
    var l = fxLayer(); if (!l) return;
    var box = document.createElement('div');
    box.className = 'vp-fx-zip';
    box.innerHTML = ZIP_IMG ? '<img src="' + esc(ZIP_IMG) + '" alt="Zip it">' : ZIP_SVG;
    l.appendChild(box);
    // From very small to full size, held there 2 seconds, then gone: once (CSS animation vp-zip, 4.6 s).
    box.addEventListener('animationend', function () { fxDone(l); });
    setTimeout(function () { if (!l.hidden) fxDone(l); }, 5600);
  }
  /* Popcorn: kernels pop and fly up on a canvas over the screen for a few seconds. */
  function popcorn() {
    var l = fxLayer(); if (!l) return;
    var cv = document.createElement('canvas'), ctx = cv.getContext('2d');
    var W = cv.width = window.innerWidth, H = cv.height = window.innerHeight; l.appendChild(cv);
    var pops = [], t0 = performance.now(), DUR = 4500;
    function kernel(t) {
      return { x: W * (0.15 + Math.random() * 0.7), y: H + 20, vx: (Math.random() - 0.5) * 7, vy: -(9 + Math.random() * 11),
        r: 12 + Math.random() * 14, rot: Math.random() * 6, vr: (Math.random() - 0.5) * 0.3, born: t, puffs: 3 + (Math.random() * 3 | 0) };
    }
    function drawPop(p) {
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot);
      for (var i = 0; i < p.puffs; i++) {
        var a = i / p.puffs * Math.PI * 2, rx = Math.cos(a) * p.r * 0.45, ry = Math.sin(a) * p.r * 0.45;
        ctx.beginPath(); ctx.fillStyle = i % 2 ? '#FFFDF4' : '#FFF3CF'; ctx.arc(rx, ry, p.r * 0.62, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = 'rgba(160,120,40,.35)'; ctx.lineWidth = 1.5; ctx.stroke();
      }
      ctx.beginPath(); ctx.fillStyle = '#E0A93A'; ctx.arc(p.r * 0.15, p.r * 0.2, p.r * 0.18, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
    function frame(now) {
      var t = now - t0;
      if (t < DUR - 1200) for (var k = 0; k < 4; k++) if (Math.random() < 0.55) pops.push(kernel(now));
      ctx.clearRect(0, 0, W, H);
      ctx.globalAlpha = t > DUR - 800 ? Math.max(0, (DUR - t) / 800) : 1;
      pops.forEach(function (p) { p.vy += 0.38; p.x += p.vx; p.y += p.vy; p.rot += p.vr; drawPop(p); });
      pops = pops.filter(function (p) { return p.y < H + 60; });
      // a bucket at the bottom
      ctx.fillStyle = '#C62828'; ctx.beginPath(); ctx.moveTo(W / 2 - 90, H - 140); ctx.lineTo(W / 2 + 90, H - 140); ctx.lineTo(W / 2 + 65, H); ctx.lineTo(W / 2 - 65, H); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#fff'; for (var s2 = -2; s2 <= 2; s2++) { ctx.fillRect(W / 2 + s2 * 30 - 7, H - 140, 14, 140); }
      ctx.fillStyle = '#C62828'; ctx.font = 'bold 26px Arial'; ctx.textAlign = 'center'; ctx.fillText('POPCORN', W / 2, H - 150);
      if (t < DUR) requestAnimationFrame(frame); else fxDone(l);
    }
    requestAnimationFrame(frame);
  }
  document.addEventListener('click', function (e) {
    var f = e.target.closest('[data-fx]'); if (!f) return;
    if (!can(f.getAttribute('data-fx') === 'zip' ? 'fx.zip' : 'fx.popcorn')) return;
    // Zip It! and Popcorn both play for everyone checked in to your room (owner, 2026-12-15 and 2026-12-16).
    var fk = f.getAttribute('data-fx') === 'zip' ? 'zip' : 'popcorn', fname = fk === 'zip' ? 'Zip It!' : 'Popcorn';
    if (fk === 'zip') zipIt(); else popcorn();
    var go = function () {
      return call('fx.send', { date: el.date.value, slot: el.slot.value, kind: fk }).then(function (res) {
        ws.fxSeen = ws.fxSeen || {}; ws.fxSeen[res.id] = Date.now(); saveWs();
        say($('vp-checkin-status'), fname + ' sent to everyone in ' + res.room.replace('R', 'RM') + '.', 'ok');
      });
    };
    (checkedIn() ? go() : ensureIn().then(go)).catch(function (err) { say($('vp-checkin-status'), err.message, 'error'); });
    logEvent('fx', 'Special function', f.textContent.trim());
  });
  /** A Zip It! sent to my room by someone else plays here once. */
  function fxCheck() {
    var mine = myRoomId(); if (!mine || !checkedIn() || !rooms) return;
    var r = rooms.filter(function (x) { return x.room === mine; })[0];
    if (r && r.fx) fxPlay(Object.assign({ room: mine }, r.fx));
  }
  /** Plays one Zip It! sent to my room, once, whether it came by PULSE or by a full refresh. */
  function fxPlay(f) {
    var mine = myRoomId(); if (!f || !f.id || !mine || f.room !== mine || !checkedIn()) return;
    ws.fxSeen = ws.fxSeen || {};
    if (ws.fxSeen[f.id]) return;
    ws.fxSeen[f.id] = Date.now();
    Object.keys(ws.fxSeen).forEach(function (k) { if (Date.now() - ws.fxSeen[k] > 600000) delete ws.fxSeen[k]; });
    saveWs();
    if (f.by === me.call || Date.now() - new Date(f.at).getTime() > 90000) return;
    if (f.kind === 'zip') zipIt(); else if (f.kind === 'popcorn') popcorn();
  }
  /* PULSE (owner, 2026-12-15: actions took too long to reach the other screens). Every 2.5 seconds
     the screen asks the server one cheap question, answered from its cache without opening a sheet:
     "has anything changed?" A Zip It! comes back in that same answer and plays at once; any other
     change starts a full refresh right away instead of waiting for the 15-second one. */
  var pulseV = null, pulseBusy = false, pulseAgain = false, pulseLoading = false;
  function pulseRefresh() {
    if (pulseLoading) { pulseAgain = true; return; }
    pulseLoading = true;
    // Up to 0.7 s at random (2026-12-19): every screen woken by the same change used to ask in the
    // same instant, and the server answered them one after another while MOVE and SET waited.
    setTimeout(function () {
      Promise.resolve(loadSchedule()).catch(function () {}).then(function () {
        pulseLoading = false;
        if (pulseAgain) { pulseAgain = false; pulseRefresh(); }
      });
    }, push.ready ? 0 : Math.floor(Math.random() * 700));   // the push Worker answers from memory: no need to wait
  }
  function pulseGot(res, fromPush) {
    if (!me || document.visibilityState === 'hidden') return;
    (res.fx || []).forEach(function (f) { try { fxPlay(f); } catch (e) {} });
    // From the Worker with no version yet (it had not asked the script when this screen connected):
    // the Worker sends only when something changed, so refresh.
    var changed = pulseV === null ? !!fromPush : res.v !== pulseV;
    pulseV = res.v;
    if (changed && ((!$('panel-session').hidden) || tkMain() || saOn())) pulseRefresh();
  }
  function pulse() {
    // Connected to the push Worker (2026-12-19): it sends each change, so this screen does not ask.
    if (!me || pulseBusy || document.visibilityState === 'hidden' || push.ready) return;
    pulseBusy = true;
    call('pulse', { date: el.date.value, slot: el.slot.value }).then(pulseGot).catch(function () {}).then(function () { pulseBusy = false; });
  }
  setInterval(pulse, 2500);
  /* Food, HRP, GigaParts and PARC: a pane at the very bottom, and a new-tab link (most of these sites
     refuse to be shown inside another page, and their sign-in only works in their own tab). */
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-site]'); if (!b) return;
    var url = b.getAttribute('data-site'), name = b.getAttribute('data-name');
    $('vp-sitepane-name').textContent = name;
    $('vp-sitepane-open').href = url;
    $('vp-sitepane-note').textContent = 'If ' + name + ' stays blank below, that site does not allow being shown inside the portal: use Open in a new tab (you stay signed in to your own account there).';
    $('vp-sitepane-frame').src = url;
    $('vp-sitepane').hidden = false;
    $('vp-sitepane').scrollIntoView({ block: 'end', behavior: 'smooth' });
  });
  if ($('vp-sitepane-close')) $('vp-sitepane-close').addEventListener('click', function () { $('vp-sitepane').hidden = true; $('vp-sitepane-frame').src = 'about:blank'; });

  /* ---- EVICT (owner, 2026-12-15): Admin and up, after a confirmation. ---- */
  if ($('vp-su-evict')) $('vp-su-evict').addEventListener('click', function () { if (suOpen) evictAsk(suOpen, $('vp-su-status')); });
  /** EVICT one applicant after the confirmation; st is where the result is said. */
  function evictAsk(b, st) {
    var su = suLatest(b), nm = (su && suName(su.data)) || b.name;
    ask('EVICT ' + nm + '?', '<p><strong>' + esc(nm) + '</strong> is taken out of every active screen: their room and Mode are cleared, any VE who has them loaded is unloaded, ' +
      'and a running exam is stopped and closed (kept on record as Reset). They must be loaded again to continue.</p>' +
      '<p>Nothing is erased: finished exams, history, notes and corrections stay.</p>', 'EVICT').then(function (ok) {
      if (!ok) return;
      call('applicant.evict', { bookingId: b.id, applicant: nm, date: b.date, slot: b.session }).then(function (res) {
        ws.suAt = new Date(Date.now() + 1000).toISOString(); saveWs();   // the Admin who evicted keeps the Setup pane open
        roomsTouched();
        return loadSchedule().then(function () {
          say(st, nm + ' evicted' + (res.stopped ? '; ' + res.stopped + ' unfinished exam closed' : '') + '. Load them again to continue.', 'ok');
        });
      }).catch(function (err) { say(st, err.message, 'error'); });
    });
  }
  /** Finished for the active dashboard: an exam done, or the session closed by a disposition. */
  function finished(b) {
    if (b.status === 'Done' || b.status === 'Closed') return true;
    var a = b.status !== 'In progress' && astatusOf(b);   // a Setup status like Done, No Show or Cancelled
    return !!a && TK_CLOSED.indexOf(a) >= 0;
  }
  function prevText(p) {
    try { var o = JSON.parse(p); return 'Before: ' + [o.exam, o.time, o.score, o.date, o.slot].filter(Boolean).join(' · '); } catch (e) { return String(p); }
  }
  /** A Setup status as the row's status pill: finished ones green, closed ones red, Finished brown. */
  function astatusPill(st) {
    var kind = st === 'Complete' || st === 'Done' ? 'verified' : st === 'Finished' ? 'pending' : /Cancel|No Show|Dismiss|Terminat|Duplicate|Resched/.test(st) ? 'fail' : 'pending';
    return pill(st, kind);
  }
  function astatusTag(st) {
    return st ? '<span class="vp-astag' + (st === 'Complete' || st === 'Done' ? ' vp-astag--done' : st === 'Finished' ? ' vp-astag--fin' : '') + '" title="Applicant status">' + esc(st.toUpperCase()) + '</span>' : '';
  }

  /* ------------------------------------------------------------------
   * Session Applicants status menu (owner, 2026-12-15), Team Lead and up: Mark Complete, Mark Done,
   * and Force Stop Timer (with a confirmation that names the applicant).
   * ------------------------------------------------------------------ */
  document.addEventListener('click', function (e) {
    var t = e.target.closest('[data-stmenu]'), m = $('vp-stmenu');
    if (!m) return;   // the page before 2026-12-15 has no status menu
    if (!t) { if (!e.target.closest('#vp-stmenu')) m.hidden = true; return; }
    e.preventDefault();
    var b = bookings.filter(function (x) { return x.id === t.getAttribute('data-stmenu'); })[0]; if (!b) return;
    var su = suLatest(b), nm = (su && suName(su.data)) || b.name, lk = su && su.lock;
    m.innerHTML = '<p class="vp-rooms-menu__h">' + esc(nm) + '</p>' +
      (lk && !lockYields(lk) ? '<p class="vp-stmenu__lock">🔒 Locked by ' + esc(lk.name || lk.by) + ' (' + esc(lk.role) + ')</p>' : '') +
      '<button type="button" role="menuitem" data-st-as="Complete">Mark Complete</button>' +
      '<button type="button" role="menuitem" data-st-as="Done">Mark Done</button>' +
      '<button type="button" role="menuitem" data-st-correct>✎ Correct exam…</button>' +
      (b.status === 'Closed' ? '<button type="button" role="menuitem" data-st-reopen>Reopen (undo disposition)</button>' :
        '<button type="button" role="menuitem" data-st-dispo>Disposition… (close without an exam)</button>') +
      (b.status === 'In progress' && !b.forced && can('exam.forcestop') ? '<button type="button" role="menuitem" class="vp-stmenu__stop" data-st-stop>⏹ Force Stop Timer</button>' : '');
    m.setAttribute('data-for', b.id);
    var r = t.getBoundingClientRect();
    m.style.left = Math.min(r.left + window.scrollX, window.scrollX + document.documentElement.clientWidth - 240) + 'px';
    m.style.top = (r.bottom + window.scrollY + 4) + 'px';
    m.hidden = false;
  });
  if ($('vp-stmenu')) $('vp-stmenu').addEventListener('click', function (e) {
    var m = $('vp-stmenu'), b = bookings.filter(function (x) { return x.id === m.getAttribute('data-for'); })[0]; if (!b) return;
    var su = suLatest(b), nm = (su && suName(su.data)) || b.name, st = $('vp-sched-status') || el.status;
    var asBtn = e.target.closest('[data-st-as]');
    if (asBtn) {
      m.hidden = true;
      var as = asBtn.getAttribute('data-st-as');
      call('exam.complete', { bookingId: b.id, applicant: nm, as: as, date: b.date, slot: b.session }).then(function (res) {
        say(st, nm + ' marked ' + as + (res.secs != null ? '; the timer stopped at ' + fmtDur(res.secs) : '') + '.', 'ok');
        roomsTouched(); return loadSchedule();
      }).catch(function (err) { say(st, err.message, 'error'); if (err.code === 'locked') ask('Locked', '<p>' + esc(err.message) + '</p>', 'OK', true); });
      return;
    }
    if (e.target.closest('[data-st-correct]')) { m.hidden = true; openCorrect(b, nm); return; }
    if (e.target.closest('[data-st-dispo]')) { m.hidden = true; openDispo(b, nm); return; }
    if (e.target.closest('[data-st-reopen]')) {
      m.hidden = true;
      call('applicant.dispose', { bookingId: b.id, applicant: nm, date: b.date, slot: b.session, disposition: 'Reopened' })
        .then(function () { say(st, nm + ' reopened.', 'ok'); return loadSchedule(); }).catch(function (err) { say(st, err.message, 'error'); });
      return;
    }
    if (e.target.closest('[data-st-stop]')) {
      m.hidden = true;
      ask('Force Stop Timer?', '<p>Stop the exam timer for <strong>' + esc(nm) + '</strong> (' + esc(b.resultExam || b.exams.join(' ')) + ', VE ' + esc(b.ve || '?') + ') now?</p>' +
        '<p>The time so far is kept, and the stop is recorded in the Activity Log with your name.</p>', 'Force Stop Timer').then(function (ok) {
        if (!ok) return;
        call('exam.forcestop', { bookingId: b.id, id: b.recId || '', applicant: nm }).then(function (res) {
          say(st, 'Timer stopped for ' + nm + ' at ' + fmtDur(res.secs) + '.', 'ok');
          return loadSchedule();
        }).catch(function (err) { say(st, err.message, 'error'); });
      });
    }
  });
  function manifestList(k) {
    return (sessionVes[vKey(k)] || []).slice().sort(function (a, b) { return (a.room || 'RM99').localeCompare(b.room || 'RM99', undefined, { numeric: true }) || a.call.localeCompare(b.call); });
  }
  function manifestText(k) {
    var l = manifestList(k);
    return l.length ? 'VEs: ' + l.map(function (v) { return v.call + ' ' + (v.room || '—') + ' ' + (funcList(v.func).join('+') || '—'); }).join('; ') : 'No VEs checked in to this session yet';
  }
  function showManifest(btn, k) {
    var pop = $('vp-manifest-pop'), l = manifestList(k), parts = k.split('|');
    if (!pop) return;   // the page in service before 2026-12-13 has no VE list pop-up
    pop.innerHTML = '<p class="vp-manifest__h"><span class="vp-code-tag">' + esc(parts[1]) + '</span> ' + esc(SESSION_NAME[parts[1]] || '') + ' · ' + esc(dayLabel(parts[0])) +
      ' <button type="button" class="btn vp-manifest__x" data-manifest-close aria-label="Close">✕</button></p>' +
      (l.length ? '<table class="vp-manifest__t"><thead><tr><th>VE</th><th>Room</th><th>My session function</th></tr></thead><tbody>' +
        l.map(function (v) { return '<tr><td><span class="mono">' + esc(v.call) + '</span> ' + esc(v.name) + '</td><td class="mono">' + esc(v.room || '—') + '</td><td>' + funcTag(v.func) + '</td></tr>'; }).join('') +
        '</tbody></table>' : '<p class="vp-empty">No VEs checked in to this session yet.</p>');
    var r = btn.getBoundingClientRect();
    pop.hidden = false;
    pop.style.left = Math.max(window.scrollX + 8, Math.min(r.left + window.scrollX, window.scrollX + document.documentElement.clientWidth - pop.offsetWidth - 8)) + 'px';
    pop.style.top = (r.bottom + window.scrollY + 4) + 'px';
  }
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-manifest]');
    if (b) { e.preventDefault(); showManifest(b, b.getAttribute('data-manifest')); return; }
    if ($('vp-manifest-pop') && (e.target.closest('[data-manifest-close]') || !e.target.closest('#vp-manifest-pop'))) $('vp-manifest-pop').hidden = true;
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && $('vp-manifest-pop')) $('vp-manifest-pop').hidden = true;
    var t = e.target.closest && e.target.closest('[data-manifest][role="button"]');
    if (t && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); showManifest(t, t.getAttribute('data-manifest')); }
  });

  $('vp-sched-hide').addEventListener('change', renderSchedule);
  $('vp-sched-refresh').addEventListener('click', loadSchedule);
  el.date.addEventListener('change', function () { slotCheck(); jumpPending = true; loadSchedule(); });

  /*
   * VE TASK (owner, 2026-12-15). The date is set to today (Central) at sign-in, at every Update and
   * when the calendar day turns while signed in. The session flashes when it is not the session
   * testing now, one starting within SLOT_SOON minutes, or one with an exam still in progress today.
   * Nothing is changed for the VE; the warning stops once they choose a right session.
   */
  var SLOT_SOON = 60, vetaskDay = '';
  function vetaskToday(why) {
    var today = centralDate(new Date(nowMs()));
    vetaskDay = today;
    if (el.date.value !== today) { el.date.value = today; el.date.dispatchEvent(new Event('change')); }
    slotCheck();
  }
  function slotsOk() {
    var now = nowMs(), today = centralDate(new Date(now)), ok = {};
    ok[sessionFor(new Date(now))] = 'now';
    var soon = sessionFor(new Date(now + (SLOT_SOON || 60) * 60000)); if (!ok[soon]) ok[soon] = 'soon';
    bookings.forEach(function (b) { if (b.date === today && b.status === 'In progress' && !ok[b.session]) ok[b.session] = 'testing'; });
    return ok;
  }
  /*
   * Function vs. room task (owner, 2026-12-17): when My room's task does not fit My session function,
   * the VE TASK pane flashes slowly until it does. A Testing room takes READ, RECD, AUTH, TIME, LINK,
   * VELP and DRAW only; an Observation, Tech Support or Setup room takes ADMN, ASET, ZOOM and VELP only.
   * A room with no task (and WR) is not checked. Admin and up are not warned (owner, 2026-12-21): they may
   * act as Admin in any session, whatever their session function.
   */
  var TASK_FUNCS = {
    'Testing': ['READ', 'RECD', 'AUTH', 'TIME', 'LINK', 'VELP', 'DRAW'],
    'Observation': ['ADMN', 'ASET', 'ZOOM', 'VELP'], 'Tech Support': ['ADMN', 'ASET', 'ZOOM', 'VELP'], 'Setup': ['ADMN', 'ASET', 'ZOOM', 'VELP']
  };
  function taskCheck() {
    var box = qs('.vp-mysession'), w = $('vp-taskwarn'); if (!box || !w) return;
    var rm = el.myRoom.value, room = /^RM\d{1,2}$/.test(rm || '') ? 'R' + rm.slice(2) : '';
    var r = room ? (rooms || []).filter(function (x) { return x.room === room; })[0] : null;
    var task = r && (r.on || r.task) ? r.task : '', ok = TASK_FUNCS[task], fs = funcList(myPick.get());
    var bad = !!(me && !adminFree() && ok && fs.length && fs.some(function (f) { return ok.indexOf(f) < 0; }));
    box.classList.toggle('is-taskwrong', bad);
    w.hidden = !bad;
    if (bad) w.textContent = room + ' is set to ' + task + ': My session function should be ' + ok.join(', ') + ' only.';
  }
  /*
   * Admin and up (owner, 2026-12-21): no session warning, and at each new session their session moves to it by
   * itself. A session they pick by hand stays until the next one starts. With an exam loaded and not yet sent,
   * the move waits until it is sent or cleared.
   */
  var slotNowWas = '';
  function slotAdvance() {
    if (!me) return;
    var now = sessionFor(new Date(nowMs()));
    if (!slotNowWas) { slotNowWas = now; return; }
    if (now === slotNowWas) return;
    // Mid-exam, a walk-in's result would be filed under the new session: move on once it is sent or cleared.
    if (adminFree() && ws.recId && !ws.reported && el.applicant.value.trim()) return;
    slotNowWas = now;
    if (!adminFree() || !now || el.slot.value === now) return;
    if (![].some.call(el.slot.options, function (o) { return o.value === now; })) return;
    var today = centralDate(new Date(nowMs()));
    if (el.date.value !== today) { el.date.value = today; el.date.dispatchEvent(new Event('change')); }
    el.slot.value = now; el.slot.dispatchEvent(new Event('change'));
    logEvent('session-advance', 'Session moved on', now);
  }
  function slotCheck() {
    var w = $('vp-slotwarn'); if (!w || !me) return;
    if (adminFree()) { el.slot.classList.remove('is-wrongslot'); el.date.classList.remove('is-wrongslot'); w.hidden = true; return; }
    var ok = slotsOk(), today = centralDate(new Date(nowMs()));
    var bad = el.date.value !== today || !ok[el.slot.value];
    el.slot.classList.toggle('is-wrongslot', bad);
    el.date.classList.toggle('is-wrongslot', el.date.value !== today);
    w.hidden = !bad;
    if (bad) {
      var now = Object.keys(ok).filter(function (k) { return ok[k] === 'now' || ok[k] === 'testing'; })[0], soon = Object.keys(ok).filter(function (k) { return ok[k] === 'soon'; })[0];
      w.textContent = (el.date.value !== today ? 'Not today. ' : '') + 'Testing now: ' + (now || '—') + (soon ? ' · next: ' + soon : '');
    }
  }
  el.slot.addEventListener('change', function () { slotCheck(); jumpPending = true; renderSchedule(); renderInfo(); renderPostTo(); loadSchedule(); });
  // Every 30 seconds as a fallback; PULSE (below fxPlay) brings other screens' changes within a few seconds.
  // In the Main Room layout the list stays fresh on every tab, so the tracker's alarms reach them anywhere.
  setInterval(function () {
    // On the Session tab, or anywhere in the Main Room layout, where the tracker's alarms live.
    if (me && ((!$('panel-session').hidden && document.visibilityState !== 'hidden') || tkMain() || saOn())) loadSchedule();
  }, 30000);   // a fallback now: PULSE brings changes within a few seconds (2026-12-15)
  document.addEventListener('visibilitychange', function () { if (me && document.visibilityState === 'visible' && !$('panel-session').hidden) loadSchedule(); });
  // Time colours move on their own between refreshes.

  /* ================================================================ links */
  var zoomA = $('dash-zoom');
  if (settings.zoom) zoomA.href = settings.zoom;
  $('dash-telegram').addEventListener('click', function () {
    var u = (settings.telegram || '').replace(/^@/, '');
    if (u) window.open('https://t.me/' + encodeURIComponent(u), '_blank', 'noopener');
    else openSettings();
  });
  $('dash-copy-next').addEventListener('click', function (e) {
    var b = e.currentTarget;
    logEvent('copy-next', 'Copied next-steps link', '');
    copyText(main.getAttribute('data-next-steps')).then(function () {
      b.textContent = 'Copied'; setTimeout(function () { b.textContent = 'Copy Next-Steps Link'; }, 1500);
    });
  });

  /* ======================================================== reader script */
  var frame = $('dash-reader-frame'), readerName = $('dash-reader-name'), readerTab = $('dash-reader-tab');
  function openReader(href, name, quiet) {
    if (!quiet) logEvent('script', 'Opened script', name);
    if (main.hasAttribute('data-preview')) {
      // Standalone preview outside parcradio.net: the scripts are not available here.
      frame.removeAttribute('src');
      frame.srcdoc = '<p style="font:16px system-ui;padding:2rem;color:#565E66">The <strong>' + esc(name) +
        '</strong> reader script (' + esc(href) + ') loads here on parcradio.net.</p>';
    } else frame.src = href;
    frame.title = 'Reader script: ' + name;
    readerName.textContent = name; readerTab.href = href;
    qsa('input[name="vp-script"]').forEach(function (r) { r.checked = r.value === href; });
    store.set(LS, 'vp-reader', { href: href, name: name });
  }
  qsa('input[name="vp-script"]').forEach(function (r) {
    r.addEventListener('change', function () { if (r.checked) openReader(r.value, r.getAttribute('data-name')); });
  });
  $('dash-reader-more').addEventListener('change', function (e) {
    var s = e.target; if (!s.value) return;
    openReader(s.value, s.options[s.selectedIndex].text); s.value = '';
  });
  document.querySelectorAll('a[data-reader-link]').forEach(function (a) {
    a.addEventListener('click', function (e) {
      e.preventDefault(); selectTab($('tab-session'));
      openReader(a.getAttribute('href'), a.textContent.trim());
      frame.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });
  $('dash-reader-focus').addEventListener('click', function (e) {
    var on = work.classList.toggle('is-reader-focus');
    e.currentTarget.setAttribute('aria-pressed', String(on));
    e.currentTarget.textContent = on ? 'Restore' : 'Expand';
  });
  var savedReader = store.get(LS, 'vp-reader', null);
  if (savedReader) openReader(savedReader.href, savedReader.name, true);

  /* ============================================ panels: rearrange, pop out */
  // Each layout has four places (s1-s4). A VE can drag panels between them,
  // or press ⇄; the arrangement is kept per layout in this browser.
  /* ======================= ASET pane (Setup layout, owner 2026-12-17) =======================
   * Every applicant from today into tomorrow, in time order, one line each: time, applicant, exam,
   * FRN/PIN, SQ/Age, status. The line takes the color of the room light they are in (WR, Testing…).
   * Hover opens it to a few lines with time, name, PIN, SQ and age large and bold. Double-click loads
   * it into Setup right under the list; double-click it again and Setup goes away. A line whose
   * applicant has an alarm going in the Applicant Tracker flashes too.
   */
  var asetAlarm = {}, asetSu = null;
  // ASET shows in the Setup layout (down the right) and in the Overlord Layout, down the left (owner,
  // 2026-12-19). The Overlord Layout is the Main Room layout with data-screen "ol".
  function asetOn() {
    if (!work || !$('vp-aset')) return false;   // the page before 2026-12-17 has no ASET pane
    var l = work.getAttribute('data-layout');
    return l === 'setup' || (l === 'main' && work.getAttribute('data-screen') === 'ol');
  }
  /** In the Setup layout Setup is its own pane right under ASET (owner, 2026-12-21: "together but not bound
   *  to each other"); it used to open inside the ASET pane. In the Overlord Layout it is under the Applicant
   *  Tracker in the pinned right-hand column (owner, 2026-12-19). */
  function asetSuHere() { return !!work && !!$('vp-aset') && work.getAttribute('data-layout') === 'setup'; }
  /** The Setup pane under the ASET list, shown or folded away. */
  function asetSuShow(on) {
    var box = $('vp-aset-su'); if (!box) return;
    box.hidden = !on; $('vp-aset').classList.toggle('has-su', !!on);
  }
  /** Keeps the chosen applicant's line in view above the Setup pane. */
  function asetScrollTo(id) {
    var list = $('vp-aset-list'); if (!list || !id) return;
    var li = [].filter.call(list.querySelectorAll('[data-aset]'), function (x) { return x.getAttribute('data-aset') === id; })[0]; if (!li) return;
    // The day heading stays pinned at the top of the list: the line goes just under it, not behind it.
    var day = list.querySelector('.vp-aset__day'), dh = day ? day.offsetHeight : 0;
    var r = li.getBoundingClientRect(), lr = list.getBoundingClientRect();
    if (r.top < lr.top + dh || r.bottom > lr.bottom) list.scrollTop += r.top - lr.top - dh - 6;
  }
  function asetRoomOf(b) {
    if (finished(b)) return '';
    var su = suLatest(b), d = su ? su.data : {};
    if (b.status === 'In progress' && !b.forced) return (b.where && b.where.room) || d.aroom || '';
    if (d.aphase === 'Departed') return '';
    return d.aroom || '';
  }
  function asetColor(room) {
    if (!room) return '';
    if (room === 'WR') return 'wr';
    var r = (rooms || []).filter(function (x) { return x.room === room; })[0];
    return r && r.task ? (ROOM_TASK_CLASS[r.task] || 'on') : 'on';
  }
  function asetStatus(b) {
    if (b.forced) return 'Stopped';
    if (b.status === 'In progress') return 'Testing';
    if (b.status === 'Done' || b.status === 'Closed') return b.status;
    return astatusOf(b) || b.status || 'Waiting';   // No Show, Rescheduled, Cancelled, Equipment… from Setup
  }
  function asetRender() {
    var list = $('vp-aset-list'); if (!list) return;
    if (!asetOn()) { list.innerHTML = ''; return; }
    var from = new Date(el.date.value + 'T00:00:00').getTime();
    var items = (bookings || []).filter(function (b) { return b.start && b.status !== 'Canceled' && b.status !== 'Cancelled'; })
      .sort(function (a, b) { return new Date(a.start) - new Date(b.start); });
    if (!items.length) { list.innerHTML = '<li class="vp-empty">No applicants today or tomorrow.</li>'; return; }
    var lastDay = '', lastSess = '';
    list.innerHTML = items.map(function (b) {
      var day = b.date || centralDate(new Date(b.start)), head = '', newSess = false;
      if (day !== lastDay) { head = '<li class="vp-aset__day" data-day="' + esc(day) + '">' + esc(dayLabel(day, true)) + '</li>'; lastDay = day; lastSess = ''; }
      // A very thin line where one session ends and the next begins (owner, 2026-12-17).
      if (lastSess && (b.session || '') !== lastSess) newSess = true;
      lastSess = b.session || '';
      var room = asetRoomOf(b), col = asetColor(room), sq = b.sq ? sqText(b.sq) : '', age = b.age != null ? String(b.age) : '';
      var ex = (b.exams && b.exams.length ? b.exams : [b.exam || '']).join(' ');
      var code = b.session || '', pw = paperworkOf(b);
      return head + '<li class="vp-aset__it' + (newSess ? ' is-newsess' : '') + (col ? ' rm-' + col : '') + (asetSu && asetSu === b.id ? ' is-open' : '') + '" data-aset="' + esc(b.id) + '" data-t="' + new Date(b.start).getTime() + '" data-slot="' + esc(vSlot(code)) + '" data-day="' + esc(day) + '">' +
        // One line (owner, 2026-12-17): 24-hour time, name, PIN, then exam, SQ / Age and status. FRN only on hover.
        '<div class="vp-aset__one">' +
          '<span class="vp-aset__t mono">' + esc(clock24(b.start)) + '</span>' +
          '<span class="vp-aset__n"' + (pw.length ? ' title="Paperwork needed: ' + esc(pw.join(', ')) + '"' : '') + '>' + (pw.length ? '<span class="is-pw">' + esc(b.name || '') + '</span>' : esc(b.name || '')) + '</span>' +
          '<span class="vp-aset__p mono">' + esc(b.pin || '—') + '</span>' +
          '<span class="vp-aset__x">' + esc(ex) + '</span>' +
          '<span class="vp-aset__q">' + (sq ? esc(sq) : '<span class="vp-sqtag is-needed">SQ</span>') + ' / ' + esc(age || '—') + '</span>' +
          '<span class="vp-aset__s">' + esc(asetStatus(b)) + (room ? ' · ' + esc(room) : '') + '</span>' +
        '</div>' +
        '<div class="vp-aset__big">' +
          '<div class="vp-aset__bt"><b class="mono">' + esc(clock24(b.start)) + '</b> <span>' + esc(sessionLabel(code)) + '</span></div>' +
          '<div class="vp-aset__bn"><b' + (pw.length ? ' class="is-pw"' : '') + '>' + esc(b.name || '') + '</b> ' + (b.callsign ? '<span class="mono">' + esc(b.callsign) + '</span>' : '') + ' <span>' + esc(ex) + '</span></div>' +
          (pw.length ? '<div class="vp-aset__pw">Paperwork needed: ' + esc(pw.join(', ')) + '</div>' : '') +
          '<div class="vp-aset__bp"><span>FRN <b class="mono">' + esc(b.frn || '—') + '</b></span> <span>PIN <b class="vp-pin mono">' + esc(b.pin || '—') + '</b></span></div>' +
          '<div class="vp-aset__bq"><span>SQ <b>' + (sq ? esc(sq) : 'Needed') + '</b></span> <span>Age <b>' + esc(age || '—') + '</b></span> <span>' + esc(asetStatus(b)) + (room ? ' · ' + esc(room) : '') + '</span></div>' +
          '<div class="vp-aset__hint">Double-click to ' + (asetSu === b.id ? 'close Setup' : 'load into Setup') + '</div>' +
        '</div></li>';
    }).join('');
    asetAlarmPaint();
  }
  /** 24-hour Central time, e.g. 18:15. */
  function clock24(iso) {
    try { return new Date(iso).toLocaleTimeString('en-GB', { timeZone: 'America/Chicago', hour: '2-digit', minute: '2-digit', hour12: false }); }
    catch (e) { return centralClock(iso); }
  }
  /** Paperwork needed (owner, 2026-12-17): FRN, PIN, Phone or Address missing. The server sends the
      list for every role; without it (demo, or an older server) it is worked out here. */
  function paperworkOf(b) {
    if (Array.isArray(b.paperwork)) return b.paperwork;
    if (b.replacement || b.paperwork === null) return [];
    var su = suLatest(b), d = su ? su.data : {};
    var v = function (k) { return String(d[k] || b[k] || '').trim(); };
    if (b.frn === undefined && b.phone === undefined) return [];   // an older server hides these from a VE: no way to tell
    var miss = [];
    if (!v('frn')) miss.push('FRN');
    if (!v('pin')) miss.push('PIN');
    if (!v('phone')) miss.push('Phone');
    if (!v('street') || !v('city') || !v('state') || !v('zip')) miss.push('Address');
    return miss;
  }
  function asetAlarmPaint() {
    if (!asetOn()) return;
    qsa('#vp-aset-list [data-aset]').forEach(function (li) {
      var a = asetAlarm[li.getAttribute('data-aset')] || '';
      li.classList.toggle('is-alarm', a === 'on');
      li.classList.toggle('is-alarm-crit', a === 'crit');
    });
  }
  /** Setup is a pane of its own right after ASET in the Setup layout (grid area sx), and back under the
   *  Tracker everywhere else. ASET's own Setup box stays folded away. */
  function asetPlaceSetup() {
    var su = $('vp-setup'), aset = $('vp-aset'), side = $('vp-side');
    if (!su || !aset || !side) return;   // the page before 2026-12-17 has no ASET pane
    asetSuShow(false);
    if (asetSuHere()) { if (su.previousElementSibling !== aset) aset.parentNode.insertBefore(su, aset.nextSibling); su.hidden = !setupOn(); }
    else { if (su.parentNode !== side) side.appendChild(su); su.hidden = false; if (!asetOn()) asetSu = null; }   // asetSu also marks the open line in ASET
  }
  if ($('vp-aset-list')) $('vp-aset-list').addEventListener('dblclick', function (e) {
    var li = e.target.closest('[data-aset]'); if (!li) return;
    var id = li.getAttribute('data-aset'), b = bookings.filter(function (x) { return x.id === id; })[0]; if (!b) return;
    var sel0 = window.getSelection && window.getSelection(); if (sel0) sel0.removeAllRanges();
    // A second double-click closes Setup (on any line while it is open, owner 2026-12-17): its pane shows
    // the empty note again, under ASET in the Setup layout and under the Tracker in the Overlord Layout.
    if (asetSu) { suClose(); return; }
    asetSu = id; asetPlaceSetup(); suPick(b, true);
    // …and the applicant goes into the Applicant pane (Review Purposes Only: no timer, not an attempt),
    // unless an exam already started here is not reported yet.
    if (ws.bookingId !== b.id) {
      if (ws.recId && !ws.reported && examStarted()) say($('vp-su-status'), (el.applicant.value || 'The current applicant') + ' is not reported yet, so the Applicant pane keeps them.', 'error');
      else { var keepDate = el.date.value, keepSlot = el.slot.value; loadBooking(b, null, { mode: 'review' });
        // ASET keeps the session chosen in VE TASK; only the Applicant pane changes.
        if (el.date.value !== keepDate || el.slot.value !== keepSlot) { el.date.value = keepDate; el.slot.value = keepSlot; ws.date = keepDate; ws.slot = keepSlot; saveWs(); } }
    }
    asetRender();
    var sel = window.getSelection && window.getSelection(); if (sel) sel.removeAllRanges();   // a double-click selects a word
  });
  /** Scrolls the ASET list so this line (or day heading) is the first one at the top. */
  function asetJump(li) {
    var list = $('vp-aset-list'); if (!li || !list) return;
    // Room under the last line, so any line (even late tonight) can come all the way to the top.
    list.style.paddingBottom = Math.max(0, list.clientHeight - 40) + 'px';
    var head = li.classList.contains('vp-aset__day') ? 0 : ((list.querySelector('.vp-aset__day') || {}).offsetHeight || 0);   // the day heading stays pinned on top
    list.scrollTop += li.getBoundingClientRect().top - list.getBoundingClientRect().top - head;
  }
  function asetItems() { return [].slice.call($('vp-aset-list').querySelectorAll('[data-aset]')); }
  // Now: the first applicant at or after the current time.
  if ($('vp-aset-now')) $('vp-aset-now').addEventListener('click', function () {
    var now = nowMs(), its = asetItems();
    asetJump(its.filter(function (li) { return +li.getAttribute('data-t') >= now; })[0] || its[its.length - 1]);
  });
  // Session: the first applicant of the session chosen in VE TASK.
  if ($('vp-aset-start')) $('vp-aset-start').addEventListener('click', function () {
    var its = asetItems(), today = el.date.value, slot = vSlot(el.slot.value);
    asetJump(its.filter(function (li) { return li.getAttribute('data-day') === today && li.getAttribute('data-slot') === slot; })[0]);
  });
  // Day: today from 00:00. Tomorrow: tomorrow from 00:00.
  // (The day heading stays pinned at the top, so the jump goes to that day's first line.)
  function asetDayFirst(ymd) { return asetItems().filter(function (li) { return li.getAttribute('data-day') === ymd; })[0]; }
  if ($('vp-aset-day')) $('vp-aset-day').addEventListener('click', function () { var li = asetDayFirst(el.date.value); if (li) asetJump(li); else $('vp-aset-list').scrollTop = 0; });
  if ($('vp-aset-tmrw')) $('vp-aset-tmrw').addEventListener('click', function () { asetJump(asetDayFirst(addDays(el.date.value, 1))); });

  var PANELS = {
    info:   { el: qs('.vp-info'),    title: 'Applicant' },
    timer:  { el: $('dash-session'), title: 'Exam Details' },
    list:   { el: $('vp-schedule'),  title: 'Session Applicants' },
    reader: { el: qs('.vp-work > .dash-reader'), title: 'Reader Script' }
  };
  var LAYOUTS = {
    standard: { size: { s1: 'narrow', s2: 'wide', s3: 'narrow', s4: 'wide' },   order: { info: 's1', list: 's2', timer: 's3', reader: 's4' } },
    time:     { size: { s1: 'narrow', s2: 'tall', s3: 'narrow', s4: 'narrow' }, order: { timer: 's1', reader: 's2', list: 's3', info: 's4' } },
    // READ: Current Applicant strip, then the script left to right, then the rest in a row below.
    read:     { size: { s1: 'full', s2: 'narrow', s3: 'narrow', s4: 'narrow' }, order: { reader: 's1', info: 's2', list: 's3', timer: 's4' } },
    // MAIN ROOM: the standard panels, with Setup (Team Lead and up) down the side.
    main:     { size: { s1: 'narrow', s2: 'wide', s3: 'narrow', s4: 'wide' },   order: { info: 's1', list: 's2', timer: 's3', reader: 's4' } },
    // SETUP (owner, 2026-12-17): Reader Applicant and the script across 3/4, ASET down the right; Applicant,
    // Session Applicants and the Tracker small below. No timer pane (s4 is not shown).
    setup:    { size: { s1: 'full', s2: 'narrow', s3: 'narrow', s4: 'none' },   order: { reader: 's1', info: 's2', list: 's3', timer: 's4' } }
  };
  var SLOTS = ['s1', 's2', 's3', 's4'];
  // December 10, 2026: every saved panel arrangement goes back to its layout's places once,
  // after the Main Room layout and Setup moved things around (owner asked to reset panels).
  if (ws.orderV !== 2) { ws.order = {}; ws.orderV = 2; saveWs(); }
  var popped = {};
  function currentOrder() {
    var l = work.getAttribute('data-layout'), saved = (ws.order || {})[l];
    var o = Object.assign({}, LAYOUTS[l].order);
    if (saved && SLOTS.every(function (sl) { return Object.keys(saved).some(function (k) { return saved[k] === sl; }); })) o = Object.assign(o, saved);
    return o;
  }
  function arrange() {
    var l = work.getAttribute('data-layout'), o = currentOrder();
    Object.keys(PANELS).forEach(function (k) {
      var target = popped[k] ? popped[k].holder : PANELS[k].el;
      target.style.gridArea = o[k];
      target.setAttribute('data-size', LAYOUTS[l].size[o[k]]);
      PANELS[k].el.setAttribute('data-size', LAYOUTS[l].size[o[k]]);
    });
  }
  function swapPanels(a, b) {
    if (!a || !b || a === b) return;
    var l = work.getAttribute('data-layout'), o = currentOrder(), t = o[a];
    o[a] = o[b]; o[b] = t;
    ws.order = ws.order || {}; ws.order[l] = o; saveWs();
    arrange(); jumpPending = true; renderSchedule();
  }
  function nextPanel(k) {
    var o = currentOrder(), at = SLOTS.indexOf(o[k]), want = SLOTS[(at + 1) % SLOTS.length];
    return Object.keys(o).filter(function (x) { return o[x] === want; })[0];
  }
  $('vp-arrange-reset').addEventListener('click', function () {
    if (ws.order) delete ws.order[work.getAttribute('data-layout')];
    saveWs(); arrange(); jumpPending = true; renderSchedule();
  });

  // Controls on each panel's heading: ⠿ drag, ⇄ move along, ⧉ pop out.
  Object.keys(PANELS).forEach(function (k) {
    var p = PANELS[k], head = p.el.querySelector('.dash-card__head');
    p.el.setAttribute('data-panel', k);
    var box = document.createElement('span');
    box.className = 'vp-mod';
    box.innerHTML =
      // A span, not a button: some browsers will not start a drag from a button.
      '<span class="vp-mod__btn vp-mod__grip" draggable="true" title="Drag onto another panel to swap" aria-hidden="true">⠿</span>' +
      '<button type="button" class="vp-mod__btn" data-mod="move" title="Move to the next place" aria-label="Move ' + p.title + ' to the next place">⇄</button>' +
      '<button type="button" class="vp-mod__btn" data-mod="pop" title="Pop out into its own window" aria-label="Pop ' + p.title + ' out into its own window">⧉</button>';
    head.appendChild(box);
    box.addEventListener('click', function (e) {
      var b = e.target.closest('[data-mod]'); if (!b) return;
      if (b.getAttribute('data-mod') === 'move') swapPanels(k, nextPanel(k));
      else if (popped[k]) bringBack(k); else popOut(k);
    });
    box.querySelector('.vp-mod__grip').addEventListener('dragstart', function (e) {
      e.dataTransfer.setData('text/plain', 'vp-panel:' + k);
      e.dataTransfer.effectAllowed = 'move';
      work.classList.add('is-dragging');
    });
    box.querySelector('.vp-mod__grip').addEventListener('dragend', function () {
      work.classList.remove('is-dragging');
      qsa('.vp-blk.is-drop').forEach(function (x) { x.classList.remove('is-drop'); });
    });
  });
  work.addEventListener('dragover', function (e) {
    var t = e.target.closest('.vp-blk[data-panel]'); if (!t) return;
    e.preventDefault();
    qsa('.vp-blk.is-drop').forEach(function (x) { if (x !== t) x.classList.remove('is-drop'); });
    t.classList.add('is-drop');
  });
  work.addEventListener('drop', function (e) {
    var t = e.target.closest('.vp-blk[data-panel]'); if (!t) return;
    e.preventDefault();
    var m = /^vp-panel:(\w+)$/.exec(e.dataTransfer.getData('text/plain') || '');
    t.classList.remove('is-drop'); work.classList.remove('is-dragging');
    if (m) swapPanels(m[1], t.getAttribute('data-panel'));
  });

  // Pop out: Picture-in-Picture (stays on top) where the browser has it,
  // otherwise a small window. The panel itself moves, so it keeps working.
  function popOut(k) {
    var p = PANELS[k];
    var opening = window.documentPictureInPicture
      ? window.documentPictureInPicture.requestWindow({ width: k === 'reader' ? 760 : 460, height: 720 }).catch(function () { return null; })
      : Promise.resolve(window.open('', 'vp-' + k, 'popup,width=' + (k === 'reader' ? 800 : 500) + ',height=760'));
    opening.then(function (w) {
      if (!w) { say(el.status, 'The browser blocked the pop-out window. Allow pop-ups for this site and try again.', 'error'); return; }
      var d = w.document;
      d.title = p.title + ' · PARC VE Portal';
      Array.prototype.forEach.call(document.querySelectorAll('link[rel="stylesheet"], style'), function (n) {
        if (n.tagName === 'LINK') { var l = d.createElement('link'); l.rel = 'stylesheet'; l.href = n.href; d.head.appendChild(l); }
        else d.head.appendChild(n.cloneNode(true));
      });
      ['data-theme', 'data-dash-size'].forEach(function (a) {
        var v = document.documentElement.getAttribute(a); if (v) d.documentElement.setAttribute(a, v);
      });
      d.body.className = 'dash-body';
      var m = d.createElement('main'); m.className = 'dash vp-popped'; d.body.appendChild(m);
      var holder = document.createElement('div');
      holder.className = 'dash-card vp-blk vp-holder';
      holder.innerHTML = '<p><strong>' + esc(p.title) + '</strong> is in its own window.</p><button type="button" class="btn">Bring it back</button>';
      holder.querySelector('button').addEventListener('click', function () { bringBack(k); });
      p.el.parentNode.insertBefore(holder, p.el);
      m.appendChild(p.el);
      popped[k] = { win: w, holder: holder };
      popWins.push(w);
      p.el.querySelector('[data-mod="pop"]').textContent = '⤓';
      p.el.querySelector('[data-mod="pop"]').setAttribute('aria-label', 'Bring ' + p.title + ' back into the portal');
      w.addEventListener('pagehide', function () { bringBack(k); });
      arrange();
    });
  }
  function bringBack(k) {
    var p = PANELS[k], pp = popped[k]; if (!pp) return;
    delete popped[k];
    popWins = popWins.filter(function (w) { return w !== pp.win; });
    pp.holder.parentNode.insertBefore(p.el, pp.holder);
    pp.holder.remove();
    var b = p.el.querySelector('[data-mod="pop"]');
    b.textContent = '⧉'; b.setAttribute('aria-label', 'Pop ' + p.title + ' out into its own window');
    try { pp.win.close(); } catch (e) {}
    arrange();
    if (k === 'reader' && savedReaderNow()) openReader(savedReaderNow().href, savedReaderNow().name, true);
  }
  function savedReaderNow() { return store.get(LS, 'vp-reader', null); }
  window.addEventListener('pagehide', function () { Object.keys(popped).forEach(function (k) { try { popped[k].win.close(); } catch (e) {} }); });

  work.setAttribute('data-layout', layoutFor());
  arrange();
  renderMeta();

  /* ====================================================== ExamTools pane */
  // ExamTools can sit below the Reader Script. If examtools.org will not show
  // inside another site, Own Window opens it in one named window beside the portal.
  var ET_DEFAULT = 'https://examtools.org/';
  var etPane = $('vp-et'), etFrame = $('vp-et-frame'), etWin = null;
  function etUrl() { return /^https:\/\//i.test(settings.etUrl || '') ? settings.etUrl : ET_DEFAULT; }
  function etShow(on, quiet) {
    etPane.hidden = !on;
    setToggle($('vp-et-toggle'), on);
    if (on) {
      $('vp-et-where').textContent = etUrl().replace(/^https:\/\//i, '').replace(/\/$/, '');
      if (etFrame.getAttribute('src') !== etUrl()) etFrame.setAttribute('src', etUrl());
      if (!quiet) etPane.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
    if (settings.etOn !== on) { settings.etOn = on; saveSettings(['etOn']); }
    if (!quiet) logEvent('examtools', on ? 'Added ExamTools pane' : 'Removed ExamTools pane', etUrl());
  }
  $('vp-et-toggle').addEventListener('click', function () { etShow(etPane.hidden); });
  $('vp-et-close').addEventListener('click', function () { etShow(false); });
  $('vp-et-reload').addEventListener('click', function () { etFrame.setAttribute('src', 'about:blank'); setTimeout(function () { etFrame.setAttribute('src', etUrl()); }, 50); });
  $('vp-et-taller').addEventListener('click', function (e) {
    var on = !etPane.classList.contains('is-tall');
    etPane.classList.toggle('is-tall', on); setToggle(e.currentTarget, on);
  });
  $('vp-et-window').addEventListener('click', function () {
    etWin = window.open(etUrl(), 'vp-examtools', 'popup,width=1180,height=900');
    if (!etWin) say($('vp-checkin-status'), 'The browser blocked the ExamTools window. Allow pop-ups for this site.', 'error');
    else { try { etWin.focus(); } catch (e) {} logEvent('examtools', 'Opened ExamTools window', etUrl()); }
  });
  if (settings.etOn) etShow(true, true);

  /* --------------------------------------------------------------- dialogs */
  var setDlg = $('dash-settings');
  function openSettings() {
    $('dash-telegram-user').value = settings.telegram || '';
    $('dash-zoom-url').value = settings.zoom || zoomA.href;
    $('dash-text-size').value = settings.size || 'normal';
    $('dash-remember').checked = !!settings.remember;
    fillTz();
    $('dash-tz').value = settings.tz && validTz(settings.tz) ? settings.tz : '';
    // While My Settings sets VE Local Time, this choice has no effect: say so.
    var note = $('dash-tz-note');
    if (!note) { $('dash-tz').insertAdjacentHTML('afterend', '<p class="dash-hint" id="dash-tz-note" hidden></p>'); note = $('dash-tz-note'); }
    var pt = profileTz();
    $('dash-tz').disabled = !!pt; note.hidden = !pt;
    note.textContent = pt ? 'VE Local Time uses the time zone in My Settings (' + me.tz + '). Clear "Use this time zone for VE Local Time" there to choose one here.' : '';
    $('dash-et-url').value = settings.etUrl || '';
    setDlg.showModal();
  }
  /** Every zone the browser knows, grouped by region, with Automatic first. */
  function fillTz() {
    var sel = $('dash-tz'); if (sel.options.length) return;
    var zones = [];
    try { zones = Intl.supportedValuesOf('timeZone'); } catch (e) {}
    if (!zones.length) zones = ['America/New_York', 'America/Chicago', 'America/Denver', 'America/Phoenix', 'America/Los_Angeles',
      'America/Anchorage', 'Pacific/Honolulu', 'America/Puerto_Rico', 'Pacific/Guam', 'Europe/London', 'Asia/Tokyo'];
    // US zones first: most VEs are in one.
    var us = ['America/New_York', 'America/Chicago', 'America/Denver', 'America/Phoenix', 'America/Los_Angeles', 'America/Anchorage',
      'Pacific/Honolulu', 'America/Puerto_Rico', 'Pacific/Guam', 'Pacific/Pago_Pago'].filter(validTz);
    var now = new Date();
    var label = function (z) { return z.replace(/_/g, ' ') + ' (' + tzAbbr(z, now) + ')'; };
    var html = '<option value="">Automatic: this device (' + esc(label(deviceTz)) + ')</option><optgroup label="United States">' +
      us.map(function (z) { return '<option value="' + esc(z) + '">' + esc(label(z)) + '</option>'; }).join('') + '</optgroup>';
    var groups = {};
    zones.forEach(function (z) { if (us.indexOf(z) < 0) (groups[z.split('/')[0]] = groups[z.split('/')[0]] || []).push(z); });
    Object.keys(groups).sort().forEach(function (g) {
      html += '<optgroup label="' + esc(g) + '">' + groups[g].map(function (z) { return '<option value="' + esc(z) + '">' + esc(label(z)) + '</option>'; }).join('') + '</optgroup>';
    });
    sel.innerHTML = html;
  }
  $('dash-open-settings').addEventListener('click', openSettings);
  // The VE Local Time clock has its own way in: Settings, straight to the zone.
  $('vp-local-set').addEventListener('click', function () {
    openSettings();
    var z = $('dash-tz'); z.focus(); z.scrollIntoView({ block: 'center' });
  });
  $('dash-settings-cancel').addEventListener('click', function () { setDlg.close(); });
  $('dash-settings-form').addEventListener('submit', function () {
    var wasRemember = settings.remember;
    settings.telegram = $('dash-telegram-user').value.trim();
    settings.zoom = $('dash-zoom-url').value.trim();
    settings.size = $('dash-text-size').value;
    settings.remember = $('dash-remember').checked;
    var tz = $('dash-tz').value;
    if (!$('dash-tz').disabled) settings.tz = tz && validTz(tz) ? tz : '';
    pickLocalTz();
    var et = $('dash-et-url').value.trim();
    var etChanged = (settings.etUrl || '') !== (/^https:\/\//i.test(et) ? et : '');
    settings.etUrl = /^https:\/\//i.test(et) ? et : '';
    if (etChanged && !etPane.hidden) etShow(true, true);
    saveSettings(['telegram', 'zoom', 'size', 'remember', 'tz', 'etUrl']);
    tick();
    if (settings.zoom) zoomA.href = settings.zoom;
    document.documentElement.setAttribute('data-dash-size', settings.size);
    if (wasRemember !== settings.remember) {
      store.del(wasRemember ? LS : SS, 'vp-ws'); saveWs();
      if (!settings.remember) store.del(LS, 'vp-token');
    }
  });
  $('dash-erase').addEventListener('click', function () {
    setDlg.close();
    ask('Erase saved data?', '<p>Erase this portal\'s exam log, the exam in progress and your settings from this browser?</p>', 'Erase').then(function (ok) {
      if (!ok) return;
      ['vp-ws', 'vp-settings', 'vp-reader', 'vp-outbox'].forEach(function (k) { store.del(LS, k); store.del(SS, k); });
      location.reload();
    });
  });
  document.documentElement.setAttribute('data-dash-size', settings.size || 'normal');
  $('dash-open-help').addEventListener('click', function () { $('dash-help').showModal(); });
  $('dash-help-close').addEventListener('click', function () { $('dash-help').close(); });

  var cDlg = $('vp-confirm'), cOk = $('vp-confirm-ok'), cCancel = $('vp-confirm-cancel'), cResolve = null;
  var cAlt = null;   // a third choice, made the first time one is asked for (2026-12-21); it answers 'alt'
  function ask(title, html, okLabel, infoOnly, altLabel) {
    $('vp-confirm-h').textContent = title;
    $('vp-confirm-body').innerHTML = html;
    cOk.textContent = okLabel || 'Confirm';
    cCancel.hidden = !!infoOnly;
    if (altLabel && !cAlt) {
      cAlt = document.createElement('button'); cAlt.type = 'button'; cAlt.id = 'vp-confirm-alt'; cAlt.className = cCancel.className;
      cCancel.parentNode.insertBefore(cAlt, cCancel);
      cAlt.addEventListener('click', function () { cDlg.close(); if (cResolve) cResolve('alt'); cResolve = null; });
    }
    if (cAlt) { cAlt.hidden = !altLabel; cAlt.textContent = altLabel || ''; }
    cDlg.showModal();
    return new Promise(function (res) { cResolve = res; });
  }
  /*
   * VE Page-Out, Retest Fee, REPLACEMENT exams and Next Available (owner, 2026-12-07):
   * each asks first, and each use is posted in the PARC Overlords chat with who did it.
   */
  var OVERLORD_NOTE = '<p class="vp-overlord-note">This is posted in the PARC Overlords chat with your callsign and name.</p>';
  function confirmUse(title, html, okLabel) { return ask(title, html + OVERLORD_NOTE, okLabel); }
  cOk.addEventListener('click', function () { cDlg.close(); if (cResolve) cResolve(true); cResolve = null; });
  cCancel.addEventListener('click', function () { cDlg.close(); if (cResolve) cResolve(false); cResolve = null; });
  cDlg.addEventListener('cancel', function () { if (cResolve) cResolve(false); cResolve = null; });

  /* ======================================================= TEAM LEAD: board */
  var board = [], boardHasRunning = false, boardBookings = {}, boardResets = [];
  fillSelect($('vp-board-slot'), SESSIONS.map(function (s) { return [s[0], sessionLabel(s[0])]; }), 'All sessions');
  $('vp-board-date').value = centralDate();
  $('vp-board-slot').value = defaultSlot();

  function runningSec(r) { return (Date.now() - new Date(r.started).getTime()) / 1000; }
  /** A shared stopwatch: seconds banked plus the stretch running since "since". */
  /** T-minus to the exam time: T-05:12, T-1:05:12, T-2d 03:10; after it, T+04:00. */
  function tMinus(start) {
    var d = Math.round((start - nowMs()) / 1000), sign = d >= 0 ? 'T-' : 'T+';
    d = Math.abs(d);
    var days = Math.floor(d / 86400), h = Math.floor(d % 86400 / 3600), m = Math.floor(d % 3600 / 60), sec = d % 60;
    var p2 = function (n) { return (n < 10 ? '0' : '') + n; };
    if (days) return sign + days + 'd ' + p2(h) + ':' + p2(m);
    return sign + (h ? h + ':' + p2(m) : p2(m)) + ':' + p2(sec);
  }
  function tickTMinus() {
    qsa('.vp-tminus').forEach(function (n) {
      var t = tMinus(+n.getAttribute('data-start'));
      if (n.textContent !== t) { n.textContent = t; n.classList.toggle('is-past', t.charAt(1) === '+'); }
    });
  }
  function liveSec(run) { return (run.acc || 0) + (run.since ? Math.max(0, nowMs() - run.since) / 1000 : 0); }
  /** Every live stopwatch on screen ticks with the clocks, without redrawing the lists. */
  function tickLive() {
    qsa('.vp-live').forEach(function (n) {
      var mine = n.getAttribute('data-mine') === '1';
      // Another VE's "since" is on the server's clock.
      var run = mine ? { acc: ws.sw.acc, since: ws.sw.since } : { acc: +n.getAttribute('data-acc') || 0, since: +n.getAttribute('data-since') || null };
      n.querySelector('.vp-live__t').textContent = fmtDur(mine ? swElapsed() : liveSec(run));
      n.classList.toggle('is-paused', !run.since);
      n.querySelector('.vp-live__s').textContent = run.since ? '' : 'paused';
    });
  }
  function flags(r) {
    var f = [];
    if (r.status === 'In progress' && runningSec(r) > OVERTIME_MIN * 60) f.push('Over ' + OVERTIME_MIN + ' min');
    if ((r.status === 'Reported' || r.status === 'Verified') && r.score == null) f.push('No score');
    if ((r.status === 'Reported' || r.status === 'Verified') && !sqValid(r.sq)) f.push('No SQ');
    if (r.status === 'Scheduled' && Date.now() - new Date(r.scheduled).getTime() > 15 * 60000) f.push('Not started');
    if (!r.applicant) f.push('No name');
    return f;
  }
  /**
   * Who has an exam in progress: "TIME AI1U · READ WV2P" from the functions recorded on it
   * (owner, 2026-12-09), or "AI1U testing" when no one has recorded TIME or READ.
   */
  function testingLabel(b) {
    var who = function (c) { return c === (me && me.call) ? 'You' : c; };
    var j = b.jobs || {};
    var parts = ['TIME', 'READ'].filter(function (f) { return j[f] && j[f].length; })
      .map(function (f) { return f + ' ' + j[f].map(who).join('/'); });
    return parts.length ? parts.join(' · ') : who(b.ve) + ' testing';
  }
  function pill(text, kind) { return '<span class="vp-pill vp-pill--' + kind + '">' + esc(text) + '</span>'; }

  function loadBoard() {
    var sync = $('vp-board-sync');
    say(sync, 'Loading…');
    var date = $('vp-board-date').value;
    return Promise.all([call('results.list', { date: date }), call('schedule.list', { date: date })]).then(function (both) {
      // Reset results stay on file but leave the board: the applicant is Waiting again.
      boardResets = (both[0].results || []).filter(function (r) { return r.status === 'Reset'; });
      board = (both[0].results || []).filter(function (r) { return r.status !== 'Reset'; });
      var byId = boardBookings = {};
      (both[1].bookings || []).forEach(function (b) { byId[b.id] = b; });
      board.forEach(function (r) {
        var bk = r.bookingId && byId[r.bookingId]; if (!bk) return;
        if (!r.sq) r.sq = bk.sq || '';
        if (r.age == null && bk.age) r.age = bk.age;
      });
      // Booked applicants nobody has started yet join the board as Scheduled.
      (both[1].bookings || []).forEach(function (b) {
        if (b.status !== 'Waiting' && b.status !== 'Pending') return;
        board.push({ id: 'booking:' + b.id, bookingOnly: true, applicant: b.name, exam: b.exams[0], exams: b.exams,
          slot: b.session, scheduled: b.start, date: b.date, ve: '', room: '', status: 'Scheduled', score: null, elapsed: null,
          bookingId: b.status === 'Pending' ? '' : b.id, sq: b.sq || '', age: b.age || null, replacement: !!b.replacement, pending: b.status === 'Pending' });
      });
      var ves = {};
      board.forEach(function (r) { if (r.ve) ves[r.ve] = 1; });
      var sel = $('vp-board-ve'), keep = sel.value;
      fillSelect(sel, Object.keys(ves).sort(), 'All VEs'); sel.value = keep;
      renderBoard();
      loadRoster();
      loadRepl();
      loadFees();
      say(sync, 'Updated ' + new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' }), 'ok');
    }).catch(function (err) { say(sync, err.message, 'error'); });
  }
  function boardRows() {
    var slot = $('vp-board-slot').value, ve = $('vp-board-ve').value, st = $('vp-board-status').value;
    return board.filter(function (r) {
      if (slot && r.slot !== slot) return false;
      if (ve && r.ve !== ve) return false;
      if (st === 'needs') return flags(r).length > 0;
      if (st && r.status !== st) return false;
      return true;
    }).sort(function (a, b) {
      var order = { 'In progress': 0, 'Scheduled': 1, 'Reported': 2, 'Verified': 3 };
      if (a.status === 'Scheduled' && b.status === 'Scheduled') return a.scheduled < b.scheduled ? -1 : 1;
      return (order[a.status] - order[b.status]) || (a.started < b.started ? 1 : -1);
    });
  }
  function renderBoard() {
    var rows = boardRows();
    var slot = $('vp-board-slot').value;
    var all = board.filter(function (r) { return !slot || r.slot === slot; });
    var n = function (fn) { return all.filter(fn).length; };
    var done = all.filter(function (r) { return r.elapsed != null && r.status !== 'In progress'; });
    var avg = done.length ? done.reduce(function (s, r) { return s + r.elapsed; }, 0) / done.length : 0;
    var needs = n(function (r) { return flags(r).length; });
    var tile = function (label, value, mod) {
      return '<div class="vp-tile' + (mod ? ' vp-tile--' + mod : '') + '"><p class="vp-tile__label">' + label + '</p><p class="vp-tile__value">' + value + '</p></div>';
    };
    $('vp-board-tiles').innerHTML =
      tile('Booked', all.filter(function (r) { return r.bookingOnly || r.bookingId; }).length) +
      tile('Not started', n(function (r) { return r.status === 'Scheduled' && flags(r).length; }), n(function (r) { return r.status === 'Scheduled' && flags(r).length; }) ? 'alert' : '') +
      tile('In progress', n(function (r) { return r.status === 'In progress'; })) +
      tile('Awaiting verify', n(function (r) { return r.status === 'Reported'; }), n(function (r) { return r.status === 'Reported'; }) ? 'alert' : '') +
      tile('Verified', n(function (r) { return r.status === 'Verified'; }), 'ok') +
      tile('Passed', n(function (r) { return r.passed === true; })) +
      tile('Not passed', n(function (r) { return r.passed === false; })) +
      tile('Average time', done.length ? fmtDur(avg) : '—') +
      tile('Needs attention', needs, needs ? 'alert' : '');
    $('vp-board-count').textContent = needs || '';

    boardHasRunning = false;
    var body = $('vp-board-body');
    if (!rows.length) {
      body.innerHTML = '<tr><td colspan="10"><p class="vp-empty">No applicants booked or reported for this session.</p></td></tr>';
      return;
    }
    body.innerHTML = rows.map(function (r) {
      var x = EXAMS[r.exam] || { name: r.exam };
      var f = flags(r);
      var time;
      if (r.status === 'In progress') {
        boardHasRunning = true;
        var paused = r.run && !r.run.since;
        time = fmtDur(r.run ? liveSec(r.run) : runningSec(r)) + ' <span class="dash-tag">' + (paused ? 'paused' : 'running') + '</span>';
      }
      else time = r.elapsed == null ? '—' : fmtDur(r.elapsed) + (r.timeBy ? ' <span class="dash-tag" title="Typed by hand by ' + esc(r.timeBy) + '">typed</span>' : '');
      var result = r.passed === true ? pill('Pass', 'pass') : r.passed === false ? pill('Not passed', 'fail') + ' ' + feeChip(feeOf(r)) : '—';
      var status = r.status === 'Verified' ? pill('Verified', 'verified')
        : r.status === 'Reported' ? pill('Reported', 'reported')
        : r.pending ? pill('Waiting for sign-up', 'pending')
        : r.status === 'Scheduled' ? pill('Scheduled', 'inactive') : pill('In progress', 'progress');
      if (r.status === 'Scheduled') time = '—';
      var verifiedTitle = r.verifiedBy ? ' title="Verified by ' + esc(r.verifiedBy) + ' ' + esc(localWhen(r.verifiedAt)) + '"' : '';
      var crewBtn = '<button type="button" class="btn" data-crew="' + esc(r.id) + '">Crew</button> ';
      var fee = feeOf(r);
      if (r.passed === false && !fee) crewBtn = '<button type="button" class="btn vp-feebtn" data-fee="' + esc(r.id) + '">Retest Fee</button> ' + crewBtn;
      var action = r.status === 'Reported' ? '<button type="button" class="btn" data-verify="' + esc(r.id) + '">Verify</button>'
        : r.status === 'Verified' ? '<button type="button" class="btn" data-unverify="' + esc(r.id) + '"' + verifiedTitle + '>Undo</button>' : '';
      return '<tr>' +
        '<td data-label="Applicant">' + (esc(r.applicant) || '<span class="vp-flag">(no name)</span>') +
          (r.replacement || (boardBookings[r.bookingId] || {}).replacement ? ' <span class="vp-repltag">REPLACEMENT</span>' : '') +
          (isYouth(r.age) ? ' <span class="vp-youth">YOUTH · ' + esc(r.age) + '</span>' : r.age > 0 && r.age < 19 ? '<span class="vp-minor">Age ' + esc(r.age) + '</span>' : '') +
          (f.length ? '<br><span class="vp-flag">⚠ ' + esc(f.join(' · ')) + '</span>' : '') + '</td>' +
        '<td data-label="Exam">' + examBadges(r.bookingOnly ? r.exams : [r.exam]) + '</td>' +
        '<td data-label="SQ">' + sqCell(r) + '</td>' +
        '<td data-label="Session" class="num"><span class="vp-code-tag" title="' + esc(SESSION_NAME[r.slot] || '') + '">' + esc(r.slot || '') + '</span> ' +
          (r.scheduled ? esc(centralClock(r.scheduled)) : '') + '</td>' +
        '<td data-label="VE"><span class="call">' + (esc(r.ve) || '—') + '</span>' + (r.room ? '<span class="vp-sub vp-code-tag">' + esc(r.room) + '</span>' : '') + '</td>' +
        '<td data-label="Time" class="num">' + time + (r.started ? '<span class="vp-sub">from ' + utcTime(r.started) + 'Z</span>' : '') + '</td>' +
        '<td data-label="Score" class="num">' + (r.score == null ? '—' : r.score + '/' + r.out) + '</td>' +
        '<td data-label="Result">' + result + '</td>' +
        '<td data-label="Status"' + verifiedTitle + '>' + status + '</td>' +
        '<td class="actions">' + crewBtn + action + '</td></tr>';
    }).join('');
  }
  function sqCell(r) {
    var v = r.sq || '', isOther = v.indexOf('OTHER:') === 0;
    return '<select class="dash-input vp-sqcell' + (v ? '' : ' is-needed') + '" data-sq-for="' + esc(r.id) + '" aria-label="SQ for ' + esc(r.applicant) + '">' +
      '<option value="">SQ Needed</option>' +
      SQ.map(function (x) { return '<option value="' + x[0] + '"' + (x[0] === v ? ' selected' : '') + '>' + esc(x[1]) + '</option>'; }).join('') +
      (isOther ? '<option value="' + esc(v) + '" selected>Other: ' + esc(v.slice(6)) + '</option>' : '') +
      '<option value="OTHER">Other…</option></select>';
  }
  function saveSq(id, v) {
    var r = board.filter(function (x) { return x.id === id; })[0]; if (!r) return;
    call('sq.set', { resultId: r.bookingOnly ? '' : r.id, bookingId: r.bookingId || '', sq: v })
      .then(loadBoard).catch(function (err) { say($('vp-board-sync'), err.message, 'error'); });
  }
  $('vp-board-body').addEventListener('change', function (e) {
    var sel = e.target.closest('[data-sq-for]'); if (!sel) return;
    var id = sel.getAttribute('data-sq-for');
    if (sel.value === 'OTHER') {
      var td = sel.parentNode;
      td.innerHTML = '<form class="vp-sqform" data-sq-form="' + esc(id) + '"><input class="dash-input is-needed vp-sqcell" maxlength="40" placeholder="Source" aria-label="Other SQ source" required>' +
        '<button type="submit" class="btn">Set</button></form>';
      td.querySelector('input').focus();
      return;
    }
    if (sel.value) saveSq(id, sel.value);
  });
  $('vp-board-body').addEventListener('submit', function (e) {
    var f = e.target.closest('[data-sq-form]'); if (!f) return;
    e.preventDefault();
    var t = f.querySelector('input').value.trim();
    if (!t) { f.querySelector('input').focus(); return; }
    saveSq(f.getAttribute('data-sq-form'), 'OTHER:' + t);
  });
  $('vp-board-body').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b || b.type === 'submit') return;
    if (b.hasAttribute('data-crew')) { openCrew(b.getAttribute('data-crew')); return; }
    if (b.hasAttribute('data-fee')) { openFee(board.filter(function (x) { return x.id === b.getAttribute('data-fee'); })[0]); return; }
    var id = b.getAttribute('data-verify') || b.getAttribute('data-unverify');
    if (!id) return;
    b.disabled = true;
    call('results.verify', { id: id, undo: b.hasAttribute('data-unverify') }).then(function (res) {
      // On the first Verify the server posts the line to Telegram and fills the sheets; say what it did.
      var vr = board.filter(function (x) { return x.id === id; })[0];
      return loadBoard().then(function () {
        var msg = res && res.published && res.published.length ? 'Verified. ' + res.published.join('. ') + '.' : '';
        if (!vr || !vr.slot || b.hasAttribute('data-unverify')) { if (msg) say($('vp-board-sync'), msg, 'ok'); return; }
        // FR-05: before the session is submitted, name anyone marked absent who is still on ExamTools.
        return call('session.roster', { date: vr.date || $('vp-board-date').value, slot: vr.slot }).then(function (rr) {
          var left = etLeftover(rr.examtools, rr.ves || [], rr.etProtected || [], rr.etPending || []);
          if (left.length) msg += (msg ? ' ' : '') + 'Still on the ' + vr.slot + ' ExamTools session though marked absent: ' + left.join(', ') +
            '. Remove them under VEs in This Session before the session is submitted.';
          if (msg) say($('vp-board-sync'), msg, left.length ? 'error' : 'ok');
        }, function () { if (msg) say($('vp-board-sync'), msg, 'ok'); });
      });
    })
      .catch(function (err) { b.disabled = false; say($('vp-board-sync'), err.message, 'error'); });
  });
  ['vp-board-date'].forEach(function (id) { $(id).addEventListener('change', loadBoard); });
  ['vp-board-slot', 'vp-board-ve', 'vp-board-status'].forEach(function (id) { $(id).addEventListener('change', renderBoard); });
  $('vp-board-slot').addEventListener('change', loadRoster);
  $('vp-board-refresh').addEventListener('click', loadBoard);
  $('vp-board-export').addEventListener('click', function () {
    var rows = [['Date', 'Session', 'Booked', 'Room', 'Applicant', 'Age', 'Exam', 'SQ', 'VE', 'Started UTC', 'Time', 'Score', 'Out of', 'Result', 'Status', 'Verified by', 'Flags']];
    boardRows().forEach(function (r) {
      rows.push([r.date, r.slot, r.scheduled ? centralClock(r.scheduled) : '', r.room, r.applicant, ageOut(r.age), r.bookingOnly ? r.exams.join('+') : r.exam, sqText(r.sq), r.ve, r.started || '', r.elapsed == null ? '' : fmtDur(r.elapsed),
        r.score == null ? '' : r.score, r.out, r.passed === true ? 'Pass' : r.passed === false ? 'Not passed' : '',
        r.status, r.verifiedBy || '', flags(r).join('; ')]);
    });
    download('PARC-session-' + $('vp-board-date').value + '.csv', csv(rows), 'text/csv');
  });
  /* ---------------------------------------- VEs in this session (Team Lead) */
  var roster = [];
  function boardSession() { return $('vp-board-slot').value; }
  /** Add VE's own session list: the session running now first, then the others. */
  function fillAddveSlot() {
    var sel = $('vp-addve-slot'); if (!sel) return;
    var now = sessionFor(new Date()), keep = sel.value;
    sel.innerHTML = SESSIONS.map(function (x) { return '<option value="' + x[0] + '">' + x[0] + (x[0] === now ? ' · now' : '') + '</option>'; }).join('');
    sel.value = keep || boardSession() || now;
  }
  fillAddveSlot();
  $('vp-board-slot').addEventListener('change', function () { if (boardSession() && $('vp-addve-slot')) $('vp-addve-slot').value = boardSession(); });
  function loadRoster() {
    var body = $('vp-svs-body'), slot = boardSession();
    if (!slot) {
      roster = [];
      body.innerHTML = '<tr><td colspan="8"><p class="vp-empty">Choose one session above to see and record its VEs.</p></td></tr>';
      $('vp-svs-count').textContent = '';
      return Promise.resolve();
    }
    return call('session.roster', { date: $('vp-board-date').value, slot: slot }).then(function (res) {
      var all = res.ves || [];
      // Absent VEs stay listed (who marked it and when) but are not counted or offered for exams.
      roster = all.filter(function (v) { return !v.absent; });
      $('vp-svs-count').textContent = roster.length || '';
      var admin = rank(me.role) >= 2;
      renderEtCheck(res.examtools, all, res.etProtected || [], res.etPending || []);
      body.innerHTML = all.length ? all.map(function (v) {
        return '<tr><td data-label="Callsign" class="call">' + esc(v.call) + '</td>' +
          '<td data-label="Name">' + esc(v.name || '') + '</td>' +
          '<td data-label="Function">' + funcTag(v.func, v.sign) + '</td>' +
          '<td data-label="Room" class="vp-code-tag">' + esc(v.room || '—') + '</td>' +
          '<td data-label="Checked in" class="num">' + (v.absent
            ? pill('Absent', 'fail') + ' <span class="dash-tag" title="Marked absent by ' + esc(v.absent) + '">' + esc(v.absent.split(' ')[0]) + '</span>'
            : v.checkin ? esc(utcTime(v.checkin)) + 'Z' : '—') + '</td>' +
          '<td data-label="On exams" class="num">' + (v.exams || 0) + '</td>' +
          '<td data-label="Added by">' + (v.addedBy && v.addedBy !== v.call ? esc(v.addedBy) + ' <span class="dash-tag">Add VE</span>' : 'Self') + '</td>' +
          '<td class="actions"><button type="button" class="btn" data-attend="' + esc(v.call) + '" data-state="' + (v.absent ? 'present' : 'absent') + '">' +
            (v.absent ? 'Mark Present' : 'Mark Absent') + '</button>' +
            (admin ? ' <button type="button" class="btn" data-rmve="' + esc(v.call) + '">Remove</button>' +
              // Stop Portal (owner, 2026-12-13): stops everything in that VE's portal except alarms.
              ' <button type="button" class="btn vp-stopbtn' + (veStops[v.call] ? ' is-on' : '') + '" data-vestop="' + esc(v.call) + '" data-on="' + (veStops[v.call] ? '' : '1') + '">' +
                (veStops[v.call] ? 'Restart Portal' : 'Stop Portal') + '</button>' : '') + '</td></tr>';
      }).join('') : '<tr><td colspan="8"><p class="vp-empty">No VEs checked in to ' + esc(slot) + ' yet.</p></td></tr>';
    }).catch(function (err) { say($('vp-svs-status'), err.message, 'error'); });
  }
  /*
   * Add VE (owner, 2026-12-21: renamed from /addve; adds and removals grouped). One callsign per box
   * (owner, 2026-12-21: a comma list made it hard to tell what was meant); + adds another box, and Add VE
   * sends every filled box. Each goes to the server as before, one after another; the bot sends the ones
   * for one session as one /addve, so the admin chat gets one message listing them all.
   */
  var ADDVE_MAX = 20;
  (function () {
    var f = $('vp-addve-form'), b = f && f.querySelector('button[type="submit"]'), i = $('vp-addve');
    if (b) b.textContent = 'Add VE';
    if (i) { i.maxLength = 10; i.placeholder = 'CALLSIGN'; i.classList.add('vp-addve__call'); }
    var l = f && f.querySelector('label[for="vp-addve"]'); if (l) l.textContent = 'Add a VE who did not sign up: one callsign per box';
    if (f && i && !$('vp-addve-plus')) {
      var plus = document.createElement('button');
      plus.type = 'button'; plus.id = 'vp-addve-plus'; plus.className = 'btn vp-addve__plus'; plus.textContent = '+';
      plus.title = 'Add another callsign'; plus.setAttribute('aria-label', 'Add another callsign box');
      i.parentNode.insertBefore(plus, i.nextSibling);   // new boxes go just before +
      plus.addEventListener('click', function () {
        if (addveBoxes().length >= ADDVE_MAX) { say($('vp-svs-status'), 'Add up to ' + ADDVE_MAX + ' VEs at a time.', 'error'); return; }
        addveBox('').focus();
      });
    }
  })();
  function addveBoxes() { return qsa('#vp-addve-form .vp-addve__call'); }
  function addveBox(val) {
    var n = document.createElement('input');
    n.type = 'text'; n.className = 'dash-input vp-addve__call vp-addve__extra'; n.maxLength = 10; n.placeholder = 'CALLSIGN';
    n.autocomplete = 'off'; n.spellcheck = false; n.setAttribute('aria-label', 'Another callsign to add'); n.value = val || '';
    var plus = $('vp-addve-plus'); plus.parentNode.insertBefore(n, plus);
    return n;
  }
  /** Back to one box, or one box for each callsign that still has to go. */
  function addveReset(calls) {
    qsa('#vp-addve-form .vp-addve__extra').forEach(function (n) { n.parentNode.removeChild(n); });
    $('vp-addve').value = calls[0] || ''; $('vp-addve').removeAttribute('aria-invalid');
    if ($('vp-addve-plus')) calls.slice(1).forEach(function (c) { addveBox(c); });
  }
  $('vp-addve-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var st = $('vp-svs-status'), boxes = addveBoxes().length ? addveBoxes() : [$('vp-addve')];
    // The session: the one chosen beside Add (the session running now unless changed), not the Board's filter.
    // The page in service before 2026-12-13 has no session list beside Add: it uses the Board's session.
    var pick = $('vp-addve-slot'), slot = pick ? pick.value : boardSession(), date = $('vp-board-date').value || centralDate();
    if (!slot) { say(st, pick ? 'Choose the session to add the VE to.' : 'Choose one session above first.', 'error'); (pick || $('vp-board-slot')).focus(); return; }
    // Each box holds one callsign; a box typed with several (spaces or commas) still counts each one.
    var words = [];
    boxes.forEach(function (n) {
      n.removeAttribute('aria-invalid');
      n.value.trim().replace(/^\/?addve\s+/i, '').split(/[\s,;]+/).filter(Boolean).forEach(function (w) { words.push({ w: w, n: n }); });
    });
    var bad = words.filter(function (x) { return !/^[A-Za-z0-9]{1,2}[0-9][A-Za-z0-9]{1,4}$/.test(x.w); });
    bad.forEach(function (x) { x.n.setAttribute('aria-invalid', 'true'); });
    if (!words.length || bad.length) {
      say(st, bad.length ? 'Not a callsign: ' + bad.map(function (x) { return x.w; }).join(', ') + '.' : 'Type the callsign, for example KD0XAG. Use + for another box.', 'error');
      (bad.length ? bad[0].n : boxes[0]).focus(); return;
    }
    var calls = words.map(function (x) { return x.w.toUpperCase(); }).filter(function (c, k, a) { return a.indexOf(c) === k; });
    if (calls.length > ADDVE_MAX) { say(st, 'Add up to ' + ADDVE_MAX + ' VEs at a time.', 'error'); return; }
    var btn = $('vp-addve-form').querySelector('button[type="submit"]');
    btn.disabled = true; say(st, 'Sending Add VE for ' + calls.join(', ') + ' (' + slot + ')…');
    var sent = [], already = [], unknown = [], failed = [];
    calls.reduce(function (p, c) {
      return p.then(function () {
        return call('session.addve', { date: date, slot: slot, call: c }).then(function (res) {
          sent.push(c); if (res.already) already.push(c); if (res.unknown) unknown.push(c);
        }).catch(function (err) { failed.push({ c: c, why: err.message }); });
      });
    }, Promise.resolve()).then(function () {
      btn.disabled = false;
      addveReset(failed.map(function (x) { return x.c; }));   // what did not go stays, one box each, to try again
      var msg = (sent.length ? (DEMO ? 'Demo: ' : '') + 'Sent Add VE for ' + sent.join(', ') + ' (' + slot + ') to the bot' +
          (sent.length > 1 ? '; it adds them in ExamTools together and reports in one message in the admin chat.' : '.') : '') +
        (already.length ? ' Already in the session here: ' + already.join(', ') + '.' : '') +
        (unknown.length ? ' Not on the manifest yet, so an Admin will need to add them: ' + unknown.join(', ') + '.' : '') +
        (failed.length ? ' Not sent: ' + failed.map(function (x) { return x.c + ' (' + x.why + ')'; }).join('; ') + '.' : '');
      say(st, msg.trim(), failed.length ? 'error' : 'ok');
      loadRoster();
    });
  });
  /** FR-03: who ExamTools lists on this session against who is checked in here. The portal only reads ExamTools. */
  /**
   * FR-05: VEs marked absent here who are still on the ExamTools session, less
   * protected team leads and removals already waiting for the bot.
   */
  function etLeftover(et, all, prot, pend) {
    if (!et) return [];
    return all.filter(function (v) {
      return v.absent && et.calls.indexOf(v.call) >= 0 && prot.indexOf(v.call) < 0 && pend.indexOf(v.call) < 0;
    }).map(function (v) { return v.call; });
  }
  function renderEtCheck(et, all, prot, pend) {
    var box = $('vp-etcheck'); if (!box) return;
    prot = prot || []; pend = pend || [];
    if (!et) {
      box.hidden = false;
      box.innerHTML = '<p class="dash-hint">' + (boardSession() === 'XP' ? 'Specials have no MAIN ExamTools session to compare with.'
        : 'No ExamTools reading for this session yet. The bot reads today\'s MAIN sessions every 5 minutes.') + '</p>';
      return;
    }
    var here = {}, etSet = {};
    all.forEach(function (v) { here[v.call] = v; });
    et.calls.forEach(function (c) { etSet[c] = 1; });
    // Team leads the sessions are built around stay on ExamTools by design: not a mismatch.
    var leads = et.calls.filter(function (c) { return prot.indexOf(c) >= 0 && (!here[c] || here[c].absent); });
    var notHere = et.calls.filter(function (c) { return !here[c] && prot.indexOf(c) < 0; });
    var notEt = all.filter(function (v) { return !v.absent && !etSet[v.call]; }).map(function (v) { return v.call; });
    var absentInEt = all.filter(function (v) { return v.absent && etSet[v.call] && prot.indexOf(v.call) < 0; }).map(function (v) { return v.call; });
    var canRemove = absentInEt.filter(function (c) { return pend.indexOf(c) < 0; });
    var btns = function (c) {
      return ' <button type="button" class="btn" data-attend="' + esc(c) + '" data-state="present">Check In</button>' +
        ' <button type="button" class="btn" data-attend="' + esc(c) + '" data-state="absent">Mark Absent</button>';
    };
    var when = et.updated ? ' <span class="dash-tag">ExamTools read ' + esc(utcTime(et.updated)) + 'Z</span>' : '';
    var leadNote = leads.length ? '<p class="dash-hint">Team leads kept on the ExamTools session: ' + leads.map(esc).join(', ') + '.</p>' : '';
    box.hidden = false;
    if (!notHere.length && !notEt.length && !absentInEt.length) {
      box.innerHTML = '<p class="dash-hint">' + pill('Matches ExamTools', 'verified') + ' ' + et.calls.length + ' VEs on the ExamTools session.' + when + '</p>' + leadNote;
      return;
    }
    box.innerHTML = '<p class="vp-etcheck__h">' + pill('Roster mismatch', 'soon') + ' ExamTools lists ' + et.calls.length + ', ' + roster.length + ' checked in here.' + when + '</p>' +
      (notHere.length ? '<p><strong>In ExamTools, not checked in here:</strong></p><ul class="vp-etcheck__list">' +
        notHere.map(function (c) { return '<li><span class="call">' + esc(c) + '</span>' + btns(c) + '</li>'; }).join('') + '</ul>' : '') +
      (notEt.length ? '<p><strong>Checked in here, not on the ExamTools session:</strong> ' + notEt.map(esc).join(', ') +
        '. Use Add VE to add them in ExamTools.</p>' : '') +
      (absentInEt.length ? '<p><strong>Marked absent here, still on the ExamTools session:</strong></p><ul class="vp-etcheck__list">' +
        absentInEt.map(function (c) {
          return '<li><span class="call">' + esc(c) + '</span> ' + (pend.indexOf(c) >= 0
            ? '<span class="dash-tag">Removal requested</span>'
            : '<button type="button" class="btn" data-etremove="' + esc(c) + '">Remove from ExamTools</button>') + '</li>';
        }).join('') + '</ul>' +
        (canRemove.length > 1 ? '<p><button type="button" class="btn" data-etremove-all="' + esc(canRemove.join(' ')) + '">Remove All Absent from ExamTools</button></p>' : '') : '') +
      leadNote;
  }
  /** FR-05: ask the bot to run /removeve for VEs marked absent; it reports in the admin channel. */
  function etRemove(calls) {
    var st = $('vp-svs-status'), slot = boardSession(), list = calls.join(', ');
    return ask('Remove ' + list + ' from ExamTools?',
      '<p>The bot takes ' + esc(list) + ' off the ' + esc(slot) + ' session in ExamTools and reports it in the admin channel. Use this only for VEs who are not at this session.</p>',
      'Remove from ExamTools').then(function (ok) {
      if (!ok) return loadRoster();
      return call('session.etremove', { date: $('vp-board-date').value, slot: slot, calls: calls }).then(function (res) {
        var q = res.queued || [], sk = res.skipped || [];
        say(st, (q.length ? 'Asked the bot to remove ' + q.join(', ') + ' from ExamTools' + (q.length > 1 ? ' together' : '') +
          '. It reports in the admin channel' + (q.length > 1 ? ' in one message' : '') + ' within two minutes.' : 'Nothing was sent.') +
          (sk.length ? ' Not sent: ' + sk.join('; ') + '.' : ''), q.length ? 'ok' : 'error');
        return loadRoster();
      }).catch(function (err) { say(st, err.message, 'error'); return loadRoster(); });
    });
  }
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-etremove], [data-etremove-all]'); if (!b) return;
    b.disabled = true;
    etRemove((b.getAttribute('data-etremove') || b.getAttribute('data-etremove-all')).split(' ').filter(Boolean));
  });
  /** FR-02: present or absent, in the portal only. */
  function attend(c, state) {
    var st = $('vp-svs-status');
    if (!boardSession()) { say(st, 'Choose one session above first.', 'error'); return Promise.resolve(); }
    return call('session.attend', { date: $('vp-board-date').value, slot: boardSession(), call: c, state: state }).then(function () {
      say(st, c + ' marked ' + state + ' for ' + boardSession() + '. ExamTools is not changed.', 'ok');
      return loadRoster();
    }).catch(function (err) { say(st, err.message.replace(/\/addve/g, 'Add VE'), 'error'); });   // the server's own wording, renamed
  }
  // Guarded: the encrypted page deploys from VE_Scripts on its own schedule, and a
  // missing form must not stop the rest of the portal from starting.
  if ($('vp-attend-form')) $('vp-attend-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var raw = $('vp-attend').value.trim().toUpperCase();
    if (!/^[A-Z0-9]{1,2}[0-9][A-Z0-9]{1,4}$/.test(raw)) { say($('vp-svs-status'), 'Type the callsign to check in, for example KD0XAG.', 'error'); $('vp-attend').focus(); return; }
    attend(raw, 'present').then(function () { $('vp-attend').value = ''; });
  });
  document.addEventListener('click', function (e) {
    var sb = e.target.closest('[data-vestop]'); if (!sb) return;
    var c = sb.getAttribute('data-vestop'), on = !!sb.getAttribute('data-on');
    (on ? ask('Stop ' + c + '\'s portal?', '<p>Everything in ' + esc(c) + '\'s portal stops: the stopwatch pauses, the countdown stops and the portal locks. Their alarms keep sounding. They see it on their next refresh (within a minute).</p>', 'Stop Portal') : Promise.resolve(true))
      .then(function (ok) {
        if (!ok) return;
        sb.disabled = true;
        call('ve.stop', { call: c, on: on }).then(function (res) {
          veStops = res.stops || veStops; loadRoster();
          say($('vp-svs-status'), (DEMO ? 'Demo: ' : '') + c + (on ? '\'s portal is stopped (alarms keep going).' : '\'s portal can go on.'), 'ok');
        }).catch(function (err) { sb.disabled = false; say($('vp-svs-status'), err.message, 'error'); });
      });
  });
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-attend]'); if (!b) return;
    b.disabled = true;
    attend(b.getAttribute('data-attend'), b.getAttribute('data-state'));
  });
  $('vp-svs-body').addEventListener('click', function (e) {
    var b = e.target.closest('[data-rmve]'); if (!b) return;
    var c = b.getAttribute('data-rmve');
    ask('Remove ' + c + ' from ' + boardSession() + '?', '<p>' + esc(c) + ' will be taken off this session\'s VE list. Exams they were on keep their record.</p>', 'Remove').then(function (ok) {
      if (!ok) return;
      call('session.removeve', { date: $('vp-board-date').value, slot: boardSession(), call: c }).then(loadRoster)
        .catch(function (err) { say($('vp-svs-status'), err.message, 'error'); });
    });
  });
  // The unlabelled /needves button is gone (owner, 2026-12-07): /needves is on the VE Page-Out tab.
  // An older copy of the page may still have it; hide it so nothing calls /needves from here.
  if ($('vp-signal')) $('vp-signal').hidden = true;

  /* ------------------------------------------ crew and details for one exam */
  var crewRow = null;
  function crewKey(r) { return r.bookingId || r.id; }
  function openCrew(id) {
    crewRow = board.filter(function (x) { return x.id === id; })[0]; if (!crewRow) return;
    var r = crewRow, bk = boardBookings[r.bookingId] || {};
    $('vp-crew-h').textContent = r.applicant || 'Applicant';
    var facts = [
      ['Callsign', bk.callsign || 'None'], ['FRN', bk.frn || '—'], ['PIN', bk.pin || '—'],
      ['Phone', bk.phone || '—'], ['Email', bk.email || '—'], ['Location', [bk.city, bk.state].filter(Boolean).join(', ') || '—'],
      ['Age', isYouth(r.age) ? r.age + ' (YOUTH)' : ageOut(r.age)], ['Exam', r.bookingOnly ? (r.exams || []).join(', ') : r.exam],
      ['Session', sessionLabel(r.slot) + (r.scheduled ? ', booked ' + centralClock(r.scheduled) + ' CT' : '')], ['SQ', r.sq ? sqText(r.sq) : 'Needed']
    ];
    $('vp-crew-facts').innerHTML = facts.map(function (f) {
      var v = esc(f[1]);
      if (f[0] === 'Phone' && bk.phone) v = '<a href="tel:' + esc(bk.phone.replace(/[^\d+]/g, '')) + '">' + v + '</a>';
      if (f[0] === 'Email' && bk.email) v = '<a href="mailto:' + esc(bk.email) + '">' + v + '</a>';
      return '<dt>' + esc(f[0]) + '</dt><dd>' + v + '</dd>';
    }).join('');
    fillSelect($('vp-crew-ve'), roster.map(function (v) { return [v.call, v.call + ' ' + (v.name || '')]; }), roster.length ? 'Add a VE from this session…' : 'No VEs checked in');
    crewPick.set('');
    say($('vp-crew-status'), '');
    $('vp-crew-full').hidden = rank(me.role) < 2;
    // Admin only: put the applicant back as if never run (the record is kept).
    $('vp-crew-reset').hidden = !(rank(me.role) >= 2 && !r.bookingOnly && r.status !== 'Reset');
    resetHistory(r);
    $('vp-crew').showModal();
    loadCrew();
  }
  /** When a VE loaded the applicant: each time, in Central time. */
  function loadsText(loads) {
    loads = loads || [];
    if (!loads.length) return '<span class="dash-tag">Added by Team Lead</span>';
    return loads.map(function (t) { return esc(centralClock(t)); }).join(', ') + ' CT' + (loads.length > 1 ? ' <span class="dash-tag">' + loads.length + '×</span>' : '');
  }
  /** Earlier runs an Admin reset, kept on file. */
  function resetHistory(r) {
    var list = boardResets.filter(function (x) { return (r.bookingId && x.bookingId === r.bookingId) || x.id === r.id; });
    $('vp-crew-resets').hidden = !list.length;
    $('vp-crew-resets-list').innerHTML = list.map(function (x) {
      return '<li><strong>Reset by ' + esc(x.resetBy || '—') + '</strong> ' + esc(localWhen(x.resetAt)) + ' · was ' + esc(x.resetFrom || '—') +
        ' · VE ' + esc(x.ve || '—') + ' · ' + esc(x.exam || '') + (x.score != null ? ' · ' + x.score + '/' + x.out : '') +
        (x.elapsed != null ? ' · ' + fmtDur(x.elapsed) : '') + '</li>';
    }).join('');
  }
  function loadCrew() {
    var key = crewKey(crewRow);
    call('exam.crew', { key: key }).then(function (res) {
      var list = res.crew || [];
      $('vp-crew-body').innerHTML = list.length ? list.map(function (c) {
        var ev = c.events || [], last = ev[ev.length - 1], out = last && !last.back;
        var hist = ev.filter(function (x) { return x.back; }).map(function (x) { return 'left ' + utcTime(x.out) + 'Z' + (x.back ? ', back ' + utcTime(x.back) + 'Z' : ''); }).join('; ');
        return '<tr><td class="call">' + esc(c.call) + ' <span class="dash-tag">' + esc(c.name || '') + '</span></td>' +
          '<td>' + funcTag(c.func, c.sign) + '</td>' +
          '<td class="vp-code-tag">' + esc(c.room || '') + '</td>' +
          '<td class="num">' + loadsText(c.loads) + '</td>' +
          '<td>' + (out ? '<span class="vp-left">Left ' + esc(utcTime(last.out)) + 'Z</span>' : 'Present') + (hist ? '<br><span class="dash-tag">' + esc(hist) + '</span>' : '') + '</td>' +
          '<td class="actions"><button type="button" class="btn" data-left="' + esc(c.call) + '" data-dir="' + (out ? 'back' : 'out') + '">' + (out ? 'Returned' : 'Left') + '</button></td></tr>';
      }).join('') : '<tr><td colspan="6"><p class="vp-empty">No VEs recorded on this exam yet.</p></td></tr>';
    }).catch(function (err) { say($('vp-crew-status'), err.message, 'error'); });
    call('obs.list', { key: key }).then(function (res) { $('vp-crew-obs').innerHTML = obsHtml(res.notes || []); }).catch(function () {});
  }
  $('vp-crew-body').addEventListener('click', function (e) {
    var b = e.target.closest('[data-left]'); if (!b) return;
    b.disabled = true;
    call('exam.left', { key: crewKey(crewRow), call: b.getAttribute('data-left'), dir: b.getAttribute('data-dir') }).then(loadCrew)
      .catch(function (err) { b.disabled = false; say($('vp-crew-status'), err.message, 'error'); });
  });
  $('vp-crew-add').addEventListener('submit', function (e) {
    e.preventDefault();
    var c = $('vp-crew-ve').value; if (!c) return;
    var f = crewPick.get();
    if (!f) { say($('vp-crew-status'), crewPick.multi() ? 'Tick the functions.' : 'Choose the function.', 'error'); return; }
    call('exam.assign', { key: crewKey(crewRow), bookingId: crewRow.bookingId || '', applicant: crewRow.applicant, date: crewRow.date,
      slot: crewRow.slot, call: c, func: f, room: $('vp-crew-room').value }).then(function () { loadCrew(); loadRoster(); })
      .catch(function (err) { say($('vp-crew-status'), err.message, 'error'); });
  });
  $('vp-crew-ve').addEventListener('change', function () {
    var v = roster.filter(function (x) { return x.call === $('vp-crew-ve').value; })[0]; if (!v) return;
    if (v.func || v.sign) crewPick.set(funcWithSign(v.func, v.sign));
    if (v.room) $('vp-crew-room').value = v.room;
  });
  fillSelect($('vp-crew-func'), FUNC_OPTS, 'Function…');
  fillSelect($('vp-crew-room'), ROOM_OPTS);
  var crewPick = funcPicker($('vp-crew-func'), $('vp-crew-multi'));
  $('vp-crew-reset').addEventListener('click', function () {
    var r = crewRow; if (!r) return;
    var who = r.applicant || 'this applicant';
    var out = r.status === 'Verified' || r.status === 'Reported';
    $('vp-crew').close();
    ask('Reset ' + who + '?',
      '<p>' + esc(who) + ' goes back to <strong>Waiting</strong> on Session Applicants, as if the exam had never been run.</p>' +
      '<p>Nothing is deleted. The result is kept, marked Reset by you, and the Activity Log records what it said, who reset it and when. ' +
      'The VEs who loaded the applicant and the Exam Notes stay on file.</p>' +
      (out ? '<p>A result line already posted to Telegram, and any score already written to the APL or PARC day sheet, is not taken back. Correct those by hand.</p>' : '') +
      '<label class="dash-label" for="vp-reset-reason">Reason (kept in the Activity Log)</label>' +
      '<input class="dash-input" id="vp-reset-reason" type="text" maxlength="200" autocomplete="off">', 'Reset Exam').then(function (ok) {
      if (!ok) { $('vp-crew').showModal(); return; }
      var reason = ($('vp-reset-reason') || {}).value || '';
      call('results.reset', { id: r.id, bookingId: r.bookingId || '', applicant: r.applicant, reason: reason.trim() }).then(function () {
        return loadBoard().then(function () { say($('vp-board-sync'), '✓ ' + who + ' reset to Waiting. The old result stays on file.', 'ok'); });
      }).catch(function (err) { say($('vp-board-sync'), err.message, 'error'); });
    });
  });
  $('vp-crew-close').addEventListener('click', function () { $('vp-crew').close(); });

  /* ===================================================== REPLACEMENT exams */
  // When a booking was made in error (a misspelled name, a wrong email or
  // phone...), an Admin opens a new slot at the next free 10-minute mark for
  // that applicant and gets a sign-up link with their name already filled in.
  // The original booking is left exactly as it is. The new slot shows on the
  // lists straight away, with the applicant's name in it.
  var repls = [];
  /** The next 10-minute mark from now that no other REPLACEMENT exam has. */
  function replSlot(now, taken) {
    var t = Math.ceil((now || new Date()).getTime() / 600000) * 600000;
    while ((taken || []).indexOf(t) >= 0) t += 600000;
    return new Date(t);
  }
  function replLink(base, iso, name) {
    return base.replace(/\/+$/, '') + '/' + iso + '?month=' + iso.slice(0, 7) + '&date=' + iso.slice(0, 10) +
      (name ? '&name=' + encodeURIComponent(name) : '');
  }
  /** A REPLACEMENT slot the applicant has not signed up for yet, as a list row. */
  function replPlaceholder(x) {
    return { id: 'repl:' + x.id, replId: x.id, replacement: true, date: x.date, start: x.start, session: x.session,
      name: x.forName, exams: [], status: 'Pending', callsign: '', city: '', state: '', frn: '', pin: '', sq: '', age: null };
  }
  function replMessage(r) {
    return 'Hello ' + r.forName + ',\n\n' +
      'Please use this link to sign up for your PARC amateur radio exam at ' + centralClock(r.start) + ' Central today. ' +
      'Check that your name, email, phone and address are entered exactly right.\n\n' + r.link + '\n\n— PARC VE Team';
  }
  function renderReplForm() {
    var admin = me && rank(me.role) >= 2;
    $('vp-repl-form').hidden = !admin;
    if (!admin) return;
    var taken = repls.filter(function (x) { return x.status !== 'Canceled'; }).map(function (x) { return new Date(x.start).getTime(); });
    var s2 = replSlot(new Date(), taken);
    $('vp-repl-when').innerHTML = 'The slot will be <strong>' + esc(centralClock(s2.toISOString())) + ' CT</strong> (' + esc(sessionLabel(sessionFor(s2))) + ').';
  }
  function loadRepl() {
    return call('replacement.list', { date: $('vp-board-date').value }).then(function (res) {
      repls = res.replacements || [];
      renderReplForm();
      var live = repls.filter(function (r) { return r.status !== 'Canceled'; }).length;
      $('vp-repl-count').textContent = live || '';
      var admin = rank(me.role) >= 2;
      $('vp-repl-list').innerHTML = repls.length ? repls.map(function (r) {
        var st = r.status === 'Booked' ? pill('Signed up' + (r.bookedName && r.bookedName !== r.forName ? ' as ' + r.bookedName : ''), 'verified')
          : r.status === 'Canceled' ? pill('Canceled', 'inactive')
          : new Date(r.start) < new Date() ? pill('Time passed, not signed up', 'fail') : pill('Waiting for sign-up', 'progress');
        return '<li class="vp-repl' + (r.status === 'Canceled' ? ' is-canceled' : '') + '">' +
          '<div class="vp-repl__top"><span class="vp-repltag">REPLACEMENT</span> <strong class="mono">' + esc(centralClock(r.start)) + ' CT</strong> ' +
          '<span class="vp-code-tag">' + esc(r.session) + '</span> <strong>' + esc(r.forName) + '</strong> ' + st + '</div>' +
          '<div class="vp-repl__who">Made by ' + esc(r.by) + ' at ' + esc(centralClock(r.created)) + '</div>' +
          (r.status === 'Canceled' ? '' :
          '<div class="vp-repl__link"><label class="sr-only" for="repl-' + esc(r.id) + '">Sign-up link for ' + esc(r.forName) + '</label>' +
          '<input class="dash-input mono ve-allow-copy" id="repl-' + esc(r.id) + '" readonly value="' + esc(r.link) + '">' +
          '<button type="button" class="btn" data-repl-copy="' + esc(r.id) + '">Copy Link</button>' +
          '<button type="button" class="btn" data-repl-msg="' + esc(r.id) + '">Copy Message</button>' +
          (admin ? '<button type="button" class="btn" data-repl-cancel="' + esc(r.id) + '">Cancel</button>' : '') + '</div>') + '</li>';
      }).join('') : '<li class="vp-empty">No REPLACEMENT exams for this date.</li>';
    }).catch(function (err) { say($('vp-repl-status'), err.message, 'error'); });
  }
  $('vp-repl-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var st = $('vp-repl-status'), nm = $('vp-repl-for').value.trim();
    if (!nm) { say(st, "Enter the applicant's name.", 'error'); $('vp-repl-for').focus(); return; }
    confirmUse('Are You Sure?', '<p>Create a REPLACEMENT exam for <strong>' + esc(nm) + '</strong>? A new slot opens at the next free 10-minute mark with a sign-up link for them.</p>',
      'Create REPLACEMENT Exam').then(function (ok) { if (ok) createRepl(nm); });
  });
  function createRepl(nm) {
    var st = $('vp-repl-status');
    say(st, 'Creating…');
    call('replacement.create', { forName: nm }).then(function (res) {
      $('vp-repl-for').value = '';
      var r = res.replacement;
      copyText(r.link).catch(function () {});
      say(st, (DEMO ? 'Demo: ' : '') + 'REPLACEMENT exam for ' + r.forName + ' at ' + centralClock(r.start) + ' CT created. The link is copied; send it to them now.', 'ok');
      loadBoard();
    }).catch(function (err) { say(st, err.message, 'error'); });
  }
  $('vp-repl-list').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    var id = b.getAttribute('data-repl-copy') || b.getAttribute('data-repl-msg') || b.getAttribute('data-repl-cancel');
    var r = repls.filter(function (x) { return x.id === id; })[0]; if (!r) return;
    if (b.hasAttribute('data-repl-cancel')) {
      confirmUse('Are You Sure?', '<p>Cancel the REPLACEMENT exam for <strong>' + esc(r.forName) + '</strong>? The ' + esc(centralClock(r.start)) + ' CT slot will be marked canceled here. If ' + esc(r.forName) + ' already signed up through the link, cancel that booking in Calendly as well.</p>', 'Cancel It')
        .then(function (ok) { if (ok) call('replacement.cancel', { id: id }).then(loadBoard).catch(function (err) { say($('vp-repl-status'), err.message, 'error'); }); });
      return;
    }
    var text = b.hasAttribute('data-repl-msg') ? replMessage(r) : r.link, label = b.textContent;
    logEvent('copy-replacement', b.hasAttribute('data-repl-msg') ? 'Copied REPLACEMENT message' : 'Copied REPLACEMENT link', r.forName + ' · ' + centralClock(r.start));
    copyText(text).then(function () { b.textContent = 'Copied'; setTimeout(function () { b.textContent = label; }, 1500); })
      .catch(function () { var i = $('repl-' + id); if (i) { i.select(); } say($('vp-repl-status'), 'Select the link and copy it by hand.', 'error'); });
  });
  setInterval(function () { if (me && !$('panel-board').hidden) renderReplForm(); }, 15000);

  /* ============================================================= Retest Fee */
  // Team Leads and Admins email the PARC Retest Fee link to an applicant who
  // did not pass. The link carries the applicant's email (prefilled_email) and
  // a reference (client_reference_id), so the backend can match the Stripe
  // payment to them and the list shows when they have paid.
  var RETEST_LINK = 'https://buy.stripe.com/5kAcPI8gq6Pr0x28wA';
  var fees = [], feeFor = null;
  function feeLink(f) {
    return RETEST_LINK + '?prefilled_email=' + encodeURIComponent(f.email || '') + '&client_reference_id=' + encodeURIComponent(f.id);
  }
  var PAY_TOKEN = '{PAYMENT LINK}';
  /** The message. The link is the applicant's own, put in place of {PAYMENT LINK} when it is sent or copied. */
  function feeBody(name) {
    return (name ? 'Hello ' + name + ',' : 'Hello,') + '\n\n' +
      'Thank you for testing with PARC. To retest during this session, please pay the Retest Fee with this secure Stripe link:\n\n' +
      PAY_TOKEN + '\n\n' +
      'Once you have paid, please let the VE team in your session know. We will watch for your payment to clear and then continue with your retest.\n\n' +
      '— PARC VE Team';
  }
  function fillLink(body, link) {
    return body.indexOf(PAY_TOKEN) >= 0 ? body.split(PAY_TOKEN).join(link) : body + '\n\n' + link;
  }
  /** Who a fee row belongs to on the board: by result, then booking, then name. */
  function feeOf(r) {
    return fees.filter(function (f) {
      return (r.id && f.resultId === r.id) || (r.bookingId && f.bookingId === r.bookingId) ||
        (!f.resultId && !f.bookingId && normName(f.applicant) === normName(r.applicant) && f.date === r.date);
    }).sort(function (a, b) { return a.created < b.created ? 1 : -1; })[0];
  }
  function money(f) { return '$' + Number(f.amount || 0).toFixed(2); }
  function paidLine(f) {
    var when = f.paidAt ? new Date(f.paidAt).toLocaleString('en-US', { timeZone: CENTRAL, month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
    var dash = f.paymentIntent ? 'https://dashboard.stripe.com/payments/' + encodeURIComponent(f.paymentIntent) : '';
    var a = function (txt) { return dash ? '<a href="' + esc(dash) + '" target="_blank" rel="noopener">' + esc(txt) + '</a>' : esc(txt); };
    return a(money(f)) + ' ' + esc((f.currency || 'usd').toUpperCase()) + ' ' + pill('Succeeded', 'pass') +
      (f.last4 ? ' ' + a('•••• ' + f.last4) : '') + (f.method ? ' ' + a(f.method) : '') + (when ? ' · ' + esc(when) + ' CT' : '');
  }
  function feeChip(f) {
    if (!f) return '';
    return f.status === 'Paid' ? '<span class="vp-feechip is-paid" title="Paid ' + esc(money(f)) + '">Retest Fee paid</span>'
      : '<span class="vp-feechip">Retest Fee sent</span>';
  }
  function loadFees(force) {
    var sync = $('vp-fee-sync');
    if (force) say(sync, 'Checking Stripe…');
    return call(force ? 'retest.check' : 'retest.list', { date: $('vp-board-date').value }).then(function (res) {
      fees = res.fees || [];
      $('vp-fee-count').textContent = fees.filter(function (f) { return f.status !== 'Paid'; }).length || '';
      $('vp-fee-list').innerHTML = fees.length ? fees.map(function (f) {
        return '<li class="vp-fee' + (f.status === 'Paid' ? ' is-paid' : '') + '">' +
          '<div class="vp-fee__top"><strong>' + esc(f.applicant) + '</strong> <span class="dash-tag">' + esc(f.email) + '</span>' +
          (f.exam ? ' ' + examBadges([f.exam]) : '') + '</div>' +
          '<div class="vp-fee__pay">' + (f.status === 'Paid' ? paidLine(f) : pill('Waiting for payment', 'progress') +
            ' <span class="dash-tag">sent ' + esc(localWhen(f.created)) + ' by ' + esc(f.by) + '</span>') + '</div>' +
          (f.status === 'Paid' ? '' : '<div class="vp-fee__acts"><button type="button" class="btn" data-fee-resend="' + esc(f.id) + '">Send Again</button>' +
            '<button type="button" class="btn" data-fee-copy="' + esc(f.id) + '">Copy Link</button></div>') + '</li>';
      }).join('') : '<li class="vp-empty">No Retest Fee sent on this date, and none waiting.</li>';
      if (res.checked && force) say(sync, 'Checked Stripe ' + new Date(res.checked).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }), 'ok');
      renderBoard();
    }).catch(function (err) { say(sync, err.message, 'error'); });
  }
  function openFee(row) {
    var bk = row && row.bookingId ? boardBookings[row.bookingId] || {} : {};
    feeFor = row || null;
    $('vp-fee-name').value = row ? row.applicant || '' : '';
    $('vp-fee-email').value = bk.email || (row && row.email) || '';
    $('vp-fee-body').value = feeBody($('vp-fee-name').value.trim());
    feeEdited = false;
    say($('vp-fee-status'), '');
    $('vp-fee').showModal();
    $(row ? 'vp-fee-email' : 'vp-fee-name').focus();
  }
  function feeInput(includeLinkCheck) {
    var nm = $('vp-fee-name').value.trim(), em = $('vp-fee-email').value.trim(), st = $('vp-fee-status');
    if (!nm) { say(st, "Enter the applicant's name.", 'error'); $('vp-fee-name').focus(); return null; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) { say(st, 'Enter a valid email address.', 'error'); $('vp-fee-email').focus(); return null; }
    return { applicant: nm, email: em, body: $('vp-fee-body').value, bookingId: feeFor ? feeFor.bookingId || '' : '',
      resultId: feeFor && !feeFor.bookingOnly ? feeFor.id : '', exam: feeFor ? feeFor.exam || '' : '', date: feeFor ? feeFor.date : $('vp-board-date').value };
  }
  // Keep the greeting in step with the name, unless the message has been edited by hand.
  var feeEdited = false;
  $('vp-fee-body').addEventListener('input', function () { feeEdited = true; });
  $('vp-fee-name').addEventListener('input', function () { if (!feeEdited) $('vp-fee-body').value = feeBody($('vp-fee-name').value.trim()); });
  $('vp-fee-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var d = feeInput(); if (!d) return;
    confirmUse('Are You Sure?', '<p>Email a Retest Fee payment link to <strong>' + esc(d.applicant) + '</strong> at ' + esc(d.email) + '?</p>', 'Send Retest Fee')
      .then(function (ok) { if (ok) sendFee(d); });
  });
  function sendFee(d) {
    say($('vp-fee-status'), 'Sending…');
    call('retest.send', d).then(function (res) {
      $('vp-fee').close();
      say($('vp-fee-sync'), (DEMO ? 'Demo: not actually emailed. ' : '') + 'Retest Fee sent to ' + res.fee.email + '.', 'ok');
      loadFees();
    }).catch(function (err) { say($('vp-fee-status'), err.message, 'error'); });
  }
  $('vp-fee-copy').addEventListener('click', function () {
    var d = feeInput(); if (!d) return;
    confirmUse('Are You Sure?', '<p>Create a Retest Fee payment link for <strong>' + esc(d.applicant) + '</strong> and copy the message to send by hand?</p>', 'Copy Message')
      .then(function (ok) { if (ok) copyFee(d); });
  });
  function copyFee(d) {
    // Record it first so the copied link carries a real reference.
    call('retest.send', Object.assign({ noEmail: true }, d)).then(function (res) {
      var text = fillLink(d.body, res.fee.link);
      return copyText('Subject: PARC Retest Fee\n\n' + text).then(function () {
        $('vp-fee').close(); say($('vp-fee-sync'), 'Message copied with a tracked link. Paste it into an email to ' + d.email + '.', 'ok'); loadFees();
      });
    }).catch(function (err) { say($('vp-fee-status'), err.message, 'error'); });
  }
  $('vp-fee-cancel').addEventListener('click', function () { $('vp-fee').close(); });
  $('vp-fee-new').addEventListener('click', function () { openFee(null); });
  $('vp-fee-check').addEventListener('click', function () { loadFees(true); });
  $('vp-crew-fee').addEventListener('click', function () { var r = crewRow; $('vp-crew').close(); openFee(r); });
  $('vp-fee-list').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    var f = fees.filter(function (x) { return x.id === (b.getAttribute('data-fee-resend') || b.getAttribute('data-fee-copy')); })[0]; if (!f) return;
    if (b.hasAttribute('data-fee-copy')) {
      logEvent('copy-fee', 'Copied Retest Fee link', f.applicant + ' · ' + f.email);
      copyText(f.link).then(function () { b.textContent = 'Copied'; setTimeout(function () { b.textContent = 'Copy Link'; }, 1500); });
      return;
    }
    confirmUse('Are You Sure?', '<p>Email the Retest Fee link again to <strong>' + esc(f.applicant) + '</strong> at ' + esc(f.email) + '?</p>', 'Send Again').then(function (ok) {
      if (!ok) return;
      b.disabled = true;
      call('retest.resend', { id: f.id }).then(function () { say($('vp-fee-sync'), (DEMO ? 'Demo: ' : '') + 'Sent again to ' + f.email + '.', 'ok'); b.disabled = false; })
        .catch(function (err) { b.disabled = false; say($('vp-fee-sync'), err.message, 'error'); });
    });
  });
  setInterval(function () { if (me && rank(me.role) >= 1 && !$('panel-board').hidden) loadFees(); }, 120000);

  function refreshBoardCount() {
    call('results.list', { date: centralDate() }).then(function (res) {
      var slot = defaultSlot();
      var c = (res.results || []).filter(function (r) { return r.status !== 'Reset' && r.slot === slot && flags(r).length; }).length;
      $('vp-board-count').textContent = c || '';
    }).catch(function () {});
  }
  setInterval(function () {
    if (!me) return;
    if (!$('panel-board').hidden) loadBoard();
    else if (rank(me.role) >= 1) refreshBoardCount();
  }, 30000);

  /* ========================================================= MY SETTINGS */
  // Everyone's own time zone, Telegram username and notification settings
  // (profile.get / profile.save). Contact details come from VE Roster.
  var NOTIFY_DEFAULT = { telegram: 'all', email: 'all', sms: 'urgent', hoip: 'off' };
  var NOTIFY_CHANNELS = [['telegram', 'Telegram'], ['email', 'Email'], ['sms', 'Text message'], ['hoip', 'HoIP call']];
  /** The "Soon" urgency shows as "Help Needed" (owner, 2026-12-17); the stored value stays Soon. */
  function urgLabel(u) { return u === 'Soon' ? 'Help Needed' : u || 'Routine'; }
  var NOTIFY_CHOICES = [['all', 'All page-outs'], ['soon', 'Help Needed and Urgent'], ['urgent', 'Urgent only'], ['off', 'Off']];
  function notifySummary(n) {
    n = n || NOTIFY_DEFAULT;
    var word = { all: 'All', soon: 'Help Needed and Urgent', urgent: 'Urgent only', off: 'Off' };
    return NOTIFY_CHANNELS.map(function (c) { return c[1] + ': ' + (word[n[c[0]]] || word[NOTIFY_DEFAULT[c[0]]]); }).join(' · ');
  }
  function loadProfile() {
    if (!$('vp-me-form')) return;
    var st = $('vp-me-status');
    call('profile.get').then(function (res) {
      var p = res.profile || {};
      $('vp-me-tag').textContent = p.call + ' · ' + p.role;
      if ($('vp-pin-user')) $('vp-pin-user').value = p.call || '';
      $('vp-me-facts').innerHTML = [['Name', p.name], ['Mobile (M)', p.mobile || '—'], ['Home (H)', p.home || '—'],
        ['HoIP Ext', p.hoip || '—'], ['Email', p.email || '—']].map(function (f) {
        return '<dt>' + esc(f[0]) + '</dt><dd>' + esc(f[1]) + '</dd>';
      }).join('');
      $('vp-me-tz').value = p.tz || 'Central';
      tzLocalBox().checked = !!p.tzLocal; syncTzLocalBox();
      $('vp-me-telegram').value = p.telegram || '';
      var note = { telegram: p.telegramLinked ? '' : 'Open a private chat with the PARC bot to receive Telegram messages.',
        email: p.email ? '' : 'No email address on the VE Roster.', sms: p.mobile ? '' : 'No mobile number on the VE Roster.',
        hoip: p.hoip ? '' : 'No HoIP extension on the VE Roster.' };
      $('vp-me-notify').innerHTML = NOTIFY_CHANNELS.map(function (c) {
        var cur = (p.notify || NOTIFY_DEFAULT)[c[0]];
        return '<div><label class="dash-label" for="vp-me-n-' + c[0] + '">' + c[1] + '</label>' +
          '<select class="dash-input" id="vp-me-n-' + c[0] + '" data-channel="' + c[0] + '">' +
          NOTIFY_CHOICES.map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === cur ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join('') +
          '</select>' + (note[c[0]] ? '<p class="dash-hint">' + esc(note[c[0]]) + '</p>' : '') + '</div>';
      }).join('');
    }).catch(function (err) { say(st, err.message, 'error'); });
  }
  if ($('vp-me-form')) $('vp-me-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var st = $('vp-me-status'), n = {};
    qsa('#vp-me-notify select').forEach(function (sel) { n[sel.getAttribute('data-channel')] = sel.value; });
    say(st, 'Saving…');
    var tz = $('vp-me-tz').value, tzLocal = tzLocalBox().checked;
    call('profile.save', { tz: tz, tzLocal: tzLocal, telegram: $('vp-me-telegram').value.trim(), notify: n })
      .then(function () {
        if (me) { me.tz = tz; me.tzLocal = tzLocal; }
        pickLocalTz(); tick();
        say(st, 'Saved.', 'ok');
      }).catch(function (err) { say(st, err.message, 'error'); });
  });
  /*
   * Change My PIN (owner, 2026-12-17). Code.gs checks all of this again (pinProblem_, setOwnPin_);
   * the page checks first only to save a trip. The answer carries a new sign-in, because the change
   * ends every sign-in made with the previous PIN, this one included.
   */
  function pinProblem(pin) {
    pin = String(pin == null ? '' : pin);
    if (!/^\d+$/.test(pin)) return 'A PIN may contain digits only.';
    if (pin.length < 6 || pin.length > 12) return 'A PIN must be 6 to 12 digits long.';
    if (/^(\d)\1+$/.test(pin)) return 'A PIN may not repeat a single digit.';
    if (/^(\d{2,4})\1+$/.test(pin)) return 'A PIN may not repeat a short pattern, such as 121212.';
    if ('01234567890123456789'.indexOf(pin) >= 0 || '98765432109876543210'.indexOf(pin) >= 0)
      return 'A PIN may not be a run of consecutive digits, such as 123456.';
    return '';
  }
  if ($('vp-pin-form')) $('vp-pin-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var st = $('vp-pin-status'), cur = $('vp-pin-cur').value.trim(), p1 = $('vp-pin-new').value.trim(), p2 = $('vp-pin-new2').value.trim();
    var stop = function (msg, id) { say(st, msg, 'error'); $(id).focus(); };
    if (!cur) return stop('Enter your current PIN.', 'vp-pin-cur');
    var bad = pinProblem(p1);
    if (bad) return stop(bad, 'vp-pin-new');
    if (p1 !== p2) return stop('The new PIN and its confirmation do not match.', 'vp-pin-new2');
    if (p1 === cur) return stop('The new PIN must differ from the current PIN.', 'vp-pin-new');
    say(st, 'Changing the PIN…');
    call('profile.pin', { current: cur, pin: p1, confirm: p2 }).then(function (res) {
      if (res.token) {
        token = res.token; store.set(SS, 'vp-token', token);
        if (settings.remember) store.set(LS, 'vp-token', token);
      }
      ['vp-pin-cur', 'vp-pin-new', 'vp-pin-new2'].forEach(function (id) { $(id).value = ''; });
      say(st, (DEMO ? 'Demo: no PIN was changed. ' : '') + 'Your PIN has been changed. Sign-ins on other devices have ended.' +
        (res.notified && res.notified.length ? ' A notice was sent ' + res.notified.map(function (x) { return 'by ' + x; }).join(' and ') + '.' : ''), 'ok');
    }).catch(function (err) { say(st, err.message, 'error'); });
  });
  /** "Use this time zone for VE Local Time", under My Settings' time zone (added here, not in the page). */
  function tzLocalBox() {
    var box = $('vp-me-tzlocal');
    if (!box) {
      $('vp-me-tz').insertAdjacentHTML('afterend', '<label class="dash-check" style="margin-top:var(--sp-2)">' +
        '<input type="checkbox" id="vp-me-tzlocal"> Use this time zone for VE Local Time</label>');
      box = $('vp-me-tzlocal');
      $('vp-me-tz').addEventListener('change', syncTzLocalBox);
    }
    return box;
  }
  /** "Other" is no zone the clock can show. */
  function syncTzLocalBox() {
    var b = tzLocalBox(), ok = !!PROFILE_TZ[$('vp-me-tz').value];
    b.disabled = !ok; if (!ok) b.checked = false;
  }

  /* =================================================== TEAM LEAD: phonebook */
  var contacts = [];
  function loadPhonebook() {
    return call('phonebook.list').then(function (res) { contacts = res.contacts || []; renderPhonebook(); })
      .catch(function (err) { $('vp-pb-body').innerHTML = '<tr><td colspan="11"><p class="vp-empty">' + esc(err.message) + '</p></td></tr>'; });
  }
  function pbRows() {
    var q = $('vp-pb-search').value.trim().toLowerCase(), role = $('vp-pb-role').value, inact = $('vp-pb-inactive').checked;
    return contacts.filter(function (c) {
      if (!inact && c.status === 'Inactive') return false;
      if (role && c.role !== role) return false;
      if (q && [c.call, c.name, (c.vecs || []).join(' '), c.tz, c.email].join(' ').toLowerCase().indexOf(q) < 0) return false;
      return true;
    }).sort(function (a, b) { return rank(b.role) - rank(a.role) || a.call.localeCompare(b.call); });
  }
  function roleBadge(r) {
    return '<span class="vp-role' + (r === 'Overlord' ? ' vp-role--overlord' : r === 'Super Admin' ? ' vp-role--superadmin' : r === 'Admin' ? ' vp-role--admin' : r === 'Team Lead' ? ' vp-role--lead' : '') + '">' + esc(r) + '</span>';
  }
  function statusPill(s) { return pill(s, s === 'Active' ? 'active' : s === 'Candidate' ? 'candidate' : 'inactive'); }
  function renderPhonebook() {
    var rows = pbRows();
    $('vp-pb-tag').textContent = rows.length + ' of ' + contacts.length + ' VEs';
    $('vp-pb-body').innerHTML = rows.length ? rows.map(function (c) {
      var tg = (c.telegram || '').replace(/^@/, '');
      return '<tr class="vp-contact' + (c.status === 'Inactive' ? ' is-inactive' : '') + '">' +
        '<td data-label="Callsign" class="call"><a href="https://www.qrz.com/db/' + encodeURIComponent(c.call) + '" target="_blank" rel="noopener">' + esc(c.call) + '</a></td>' +
        '<td data-label="Name">' + esc(c.name) + '</td>' +
        '<td data-label="Role">' + roleBadge(c.role) + '</td>' +
        '<td data-label="VECs">' + esc((c.vecs || []).join(', ') || '—') + '</td>' +
        '<td data-label="Mobile (M)">' + telLink(c.mobile, 'M') + '</td>' +
        '<td data-label="Home (H)">' + telLink(c.home, 'H') + '</td>' +
        '<td data-label="HoIP Ext" class="mono">' + esc(c.hoip || '—') + '</td>' +
        '<td data-label="Email">' + (c.email ? '<a href="mailto:' + esc(c.email) + '">' + esc(c.email) + '</a>' : '—') + '</td>' +
        '<td data-label="Telegram">' + (tg ? '<a href="https://t.me/' + esc(encodeURIComponent(tg)) + '" target="_blank" rel="noopener">@' + esc(tg) + '</a>' : '—') + '</td>' +
        '<td data-label="Time zone">' + esc(c.tz || '') + '</td>' +
        '<td data-label="Status">' + statusPill(c.status) + '</td></tr>';
    }).join('') : '<tr><td colspan="11"><p class="vp-empty">No VEs match.</p></td></tr>';
  }
  /** "M (251) 555-0100", dialable; a cell with two numbers links the first. */
  function telLink(num, label) {
    if (!num) return '—';
    var m = /\+?[\d(][\d\s().-]{8,}\d/.exec(num), dial = m ? m[0].replace(/[^\d+]/g, '') : '';
    return '<span class="dash-tag">' + label + '</span> ' + (dial ? '<a href="tel:' + esc(dial) + '">' + esc(num) + '</a>' : esc(num));
  }
  ['vp-pb-search', 'vp-pb-role', 'vp-pb-inactive'].forEach(function (id) {
    $(id).addEventListener('input', renderPhonebook); $(id).addEventListener('change', renderPhonebook);
  });
  $('vp-pb-copy').addEventListener('click', function (e) {
    var b = e.currentTarget;
    var text = pbRows().map(function (c) {
      return [c.call, c.name, c.role, c.mobile ? 'M ' + c.mobile : '', c.home ? 'H ' + c.home : '', c.hoip ? 'HoIP ' + c.hoip : '', c.email, c.telegram].filter(Boolean).join(' | ');
    }).join('\n');
    copyText(text).then(function () { b.textContent = 'Copied'; setTimeout(function () { b.textContent = 'Copy Visible Contacts'; }, 1500); });
  });

  /* ======================================================= ADMIN: manifest */
  var manifest = [];
  function expiryCell(v) {
    if (!v.expires) return '—';
    var d = daysUntil(v.expires);
    var when = new Date(v.expires + 'T12:00:00Z').toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });
    if (d < 0) return esc(when) + ' ' + pill('Expired', 'expired');
    if (d <= 60) return esc(when) + ' ' + pill(d + ' days', 'soon');
    return esc(when);
  }
  function loadManifest() {
    return call('manifest.list').then(function (res) { manifest = res.manifest || []; renderManifest(); })
      .catch(function (err) { $('vp-man-body').innerHTML = '<tr><td colspan="9"><p class="vp-empty">' + esc(err.message) + '</p></td></tr>'; });
  }
  function refreshManifestCount() {
    call('manifest.list').then(function (res) {
      manifest = res.manifest || [];
      var c = manifest.filter(function (v) { return v.status !== 'Inactive' && v.expires && daysUntil(v.expires) <= 60; }).length;
      $('vp-manifest-count').textContent = c || '';
    }).catch(function () {});
  }
  function pinSourceText(v) {
    if (!v || !v.hasPin) return 'No PIN yet. The VE can get one with /pin in the bot.';
    var src = v.pinSource || '';
    if (/^manual/.test(src)) { var p = src.split(' '); return 'Set by hand by ' + (p[1] || '?') + (p[2] ? ' on ' + p[2] : '') + '. It stays until the VE changes it in My Settings or with /pin in the bot.'; }
    if (src === 'bot') return 'Changed by the VE with /pin in the bot.';
    if (/^self/.test(src)) { var s = src.split(' '); return 'Chosen by the VE in My Settings' + (s[1] ? ' on ' + s[1] : '') + '.'; }
    if (src === 'email') return 'Emailed to the VE.';
    return 'PIN is set.';
  }
  function renderManifest() {
    var q = $('vp-man-search').value.trim().toLowerCase(), st = $('vp-man-status').value;
    var isOL = can('roles.manage');
    var cnt = function (fn) { return manifest.filter(fn).length; };
    var live = function (v) { return v.status !== 'Inactive'; };
    var expiring = cnt(function (v) { return live(v) && v.expires && daysUntil(v.expires) >= 0 && daysUntil(v.expires) <= 60; });
    var expired = cnt(function (v) { return live(v) && v.expires && daysUntil(v.expires) < 0; });
    var tile = function (label, value, mod) {
      return '<div class="vp-tile' + (mod ? ' vp-tile--' + mod : '') + '"><p class="vp-tile__label">' + label + '</p><p class="vp-tile__value">' + value + '</p></div>';
    };
    $('vp-man-tiles').innerHTML =
      tile('Active VEs', cnt(function (v) { return v.status === 'Active'; }), 'ok') +
      tile('Team Leads', cnt(function (v) { return live(v) && v.role === 'Team Lead'; })) +
      tile('Admins', cnt(function (v) { return live(v) && v.role === 'Admin'; })) +
      tile('Super Admin', cnt(function (v) { return live(v) && v.role === 'Super Admin'; })) +
      tile('Overlords', cnt(function (v) { return live(v) && v.role === 'Overlord'; })) +
      tile('Exceptions', cnt(function (v) { return live(v) && v.exception; })) +
      tile('Expiring ≤ 60 days', expiring, expiring ? 'alert' : '') +
      tile('Expired', expired, expired ? 'alert' : '') +
      tile('No PIN', cnt(function (v) { return live(v) && !v.hasPin; }));
    $('vp-manifest-count').textContent = (expiring + expired) || '';

    var rows = manifest.filter(function (v) {
      if (st && v.status !== st) return false;
      if (q && (v.call + ' ' + v.name).toLowerCase().indexOf(q) < 0) return false;
      return true;
    }).sort(function (a, b) {
      return (a.status === 'Inactive') - (b.status === 'Inactive') || rank(b.role) - rank(a.role) || a.call.localeCompare(b.call);
    });
    $('vp-man-body').innerHTML = rows.length ? rows.map(function (v) {
      var inactive = v.status === 'Inactive';
      return '<tr class="' + (inactive ? 'is-inactive' : '') + '">' +
        '<td data-label="Callsign" class="call">' + esc(v.call) + '</td>' +
        '<td data-label="Name">' + esc(v.name) + (v.notes ? ' <span class="dash-tag" title="' + esc(v.notes) + '">📝</span>' : '') + '</td>' +
        '<td data-label="Role">' + roleBadge(v.role) +
          (v.roleSetBy ? ' <span class="dash-tag" title="Set by hand by ' + esc(v.roleSetBy) + '; the Telegram chats do not change it">Set by hand</span>' : '') + '</td>' +
        '<td data-label="Status">' + statusPill(v.status) +
          (v.exception ? ' <span class="dash-tag" title="Kept active whatever VE Roster says. Granted by ' + esc(v.exception) + '">Exception</span>' : '') + '</td>' +
        '<td data-label="VECs">' + esc((v.vecs || []).join(', ') || '—') + '</td>' +
        '<td data-label="Expires">' + expiryCell(v) + '</td>' +
        '<td data-label="Sessions" class="num">' + (v.sessions90 || 0) + '</td>' +
        '<td data-label="PIN">' + (v.hasPin ? pill(/^manual/.test(v.pinSource || '') ? 'Set by hand' : v.pinSource === 'bot' || /^self/.test(v.pinSource || '') ? 'Set by VE' : 'Set', 'yes') : pill('Not set', 'pending')) + '</td>' +
        // What the server allows: an Overlord edits anyone; others edit themselves or a lower role.
        // Deactivating is for Overlords only, never their own account; reactivating is open to Admins.
        '<td class="actions">' + (v.call === me.call || isOL || rank(v.role) < rank(me.role)
          ? '<button type="button" class="btn" data-edit="' + esc(v.call) + '">Edit</button> ' : '') +
        (v.call !== me.call && (isOL || rank(v.role) < rank(me.role)) && (inactive || me.canDeactivate)
          ? '<button type="button" class="btn" data-toggle="' + esc(v.call) + '">' + (inactive ? 'Reactivate' : 'Deactivate') + '</button>' : '') + '</td></tr>';
    }).join('') : '<tr><td colspan="9"><p class="vp-empty">No VEs match.</p></td></tr>';
  }
  $('vp-man-search').addEventListener('input', renderManifest);
  $('vp-man-status').addEventListener('change', renderManifest);

  var veDlg = $('vp-ve-dialog'), editing = null;
  function openVe(v) {
    editing = v ? v.call : null;
    $('vp-ve-dialog-h').textContent = v ? 'Edit ' + v.call : 'Add VE';
    $('vp-ve-call').value = v ? v.call : '';
    $('vp-ve-name').value = v ? v.name : '';
    $('vp-ve-role').value = v ? v.role : 'VE';
    $('vp-ve-status').value = v ? v.status : 'Active';
    document.querySelectorAll('input[name="vp-ve-vec"]').forEach(function (c) { c.checked = !!(v && v.vecs && v.vecs.indexOf(c.value) >= 0); });
    $('vp-ve-expires').value = v ? v.expires || '' : '';
    $('vp-ve-tz').value = v ? v.tz || 'Central' : 'Central';
    $('vp-ve-phone').value = v ? v.phone || '' : '';
    $('vp-ve-email').value = v ? v.email || '' : '';
    $('vp-ve-telegram').value = v ? v.telegram || '' : '';
    $('vp-ve-notes').value = v ? v.notes || '' : '';
    $('vp-ve-pin').value = '';
    $('vp-ve-pin').placeholder = v && v.hasPin ? 'PIN is set' : 'Required to sign in';
    // Password management (owner, 2026-12-15): only an Overlord or Super Admin types a PIN. It is never
    // shown; the line under it says how the PIN now in force was set.
    $('vp-ve-pin-row').hidden = !can('ve.password');
    $('vp-ve-pin-src').textContent = pinSourceText(v);
    // Newer controls (ve-portal.html in VE_Scripts); the dialog works without them.
    var exc = $('vp-ve-exception'), sendPin = $('vp-ve-sendpin'), note = $('vp-ve-roster-note');
    if (exc) {
      exc.checked = !!(v && v.exception);
      $('vp-ve-exception-row').hidden = false;
      $('vp-ve-exception-by').textContent = v && v.exception ? ' Granted by ' + v.exception + '.' : '';
    }
    if (sendPin) sendPin.hidden = !(v && v.status !== 'Inactive');
    if ($('vp-ve-history')) $('vp-ve-history').hidden = !v;
    if ($('vp-ve-notify-note')) {
      $('vp-ve-notify-note').hidden = !v;
      $('vp-ve-notify-note').textContent = v ? 'Notifications (set by the VE in My Settings): ' + notifySummary(v.notify) : '';
    }
    // An Overlord can set any role, their own included (the server keeps one active Overlord).
    // Others: only below their own, never their own, and not a role an Overlord set by hand.
    var self = !!(v && v.call === me.call), isOL = can('roles.manage'), realOL = me.role === 'Overlord';
    Array.prototype.forEach.call($('vp-ve-role').options, function (o) {
      o.disabled = (!isOL && !(v && o.value === v.role) && rank(o.value) >= rank(me.role)) ||
        (!realOL && o.value === 'Overlord' && !(v && v.role === 'Overlord'));   // only an Overlord makes an Overlord
      o.hidden = !realOL && o.value === 'Overlord' && !(v && v.role === 'Overlord');
    });
    // The last active Overlord cannot step down (the server keeps one), so do not offer it.
    var lastOL = self && isOL && manifest.filter(function (x) { return x.role === 'Overlord' && x.status !== 'Inactive'; }).length <= 1;
    $('vp-ve-role').disabled = lastOL || (!isOL && (self || !!(v && (v.roleFromChats || v.roleSetBy))));
    if ($('vp-ve-role-note')) $('vp-ve-role-note').hidden = isOL || !(v && v.roleFromChats && !v.roleSetBy);
    var rc = $('vp-ve-rolechat');
    if (rc) {
      $('vp-ve-rolechat-row').hidden = !isOL;
      rc.checked = !(v && v.roleSetBy);
      $('vp-ve-rolechat-by').textContent = v && v.roleSetBy ? ' Set by hand by ' + v.roleSetBy + '.' : '';
    }
    $('vp-ve-status').disabled = self;
    Array.prototype.forEach.call($('vp-ve-status').options, function (o) {
      if (o.value === 'Inactive') o.disabled = !(me.canDeactivate || (v && v.status === 'Inactive'));
    });
    var fromRoster = !!(v && v.onRoster);
    if (note) note.hidden = !fromRoster;
    ['vp-ve-phone', 'vp-ve-email', 'vp-ve-expires'].forEach(function (id) { $(id).readOnly = fromRoster; });
    document.querySelectorAll('input[name="vp-ve-vec"]').forEach(function (c) { c.disabled = fromRoster && c.value !== 'GLAARG'; });
    say($('vp-ve-status-msg'), '');
    veDlg.showModal();
    $(v ? 'vp-ve-name' : 'vp-ve-call').focus();
  }
  $('vp-man-add').addEventListener('click', function () { openVe(null); });
  // Changing the role by hand takes it off the chats; the Overlord can tick the box again.
  $('vp-ve-role').addEventListener('change', function () { if ($('vp-ve-rolechat')) $('vp-ve-rolechat').checked = false; });
  $('vp-ve-cancel').addEventListener('click', function () { veDlg.close(); });
  $('vp-man-body').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    var c = b.getAttribute('data-edit') || b.getAttribute('data-toggle');
    var v = manifest.filter(function (x) { return x.call === c; })[0]; if (!v) return;
    if (b.hasAttribute('data-edit')) { openVe(v); return; }
    var to = v.status === 'Inactive' ? 'Active' : 'Inactive';
    // VE Roster does not count them as a VE: the hourly update would undo a plain Reactivate.
    var needsException = to === 'Active' && v.rosterVe === false && !v.exception && v.role === 'VE';
    ask(to === 'Inactive' ? 'Deactivate ' + v.call + '?' : 'Reactivate ' + v.call + '?',
      to === 'Inactive'
        ? '<p>' + esc(v.name) + ' will no longer be able to sign in, will drop off page-outs, and will show as inactive in the phonebook. Their past results are kept.</p>'
        : '<p>' + esc(v.name) + ' will be able to sign in again and will receive page-outs.</p>' +
          (needsException ? '<p>The VE Roster does not list ' + esc(v.call) + ' as an active, credentialed VE, so they are reactivated with an Exception. ' +
            'The hourly update from VE Roster then leaves them active until an Admin removes the Exception.</p>' : ''),
      to === 'Inactive' ? 'Deactivate' : needsException ? 'Reactivate with Exception' : 'Reactivate'
    ).then(function (ok) {
      if (!ok) return;
      call('manifest.save', { originalCall: v.call, ve: Object.assign({}, v, { status: to, exception: needsException || !!v.exception }) }).then(loadManifest)
        .catch(function (err) { ask('Could not save', '<p>' + esc(err.message) + '</p>', 'Close', true); });
    });
  });
  $('vp-ve-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var msg = $('vp-ve-status-msg');
    var callSign = $('vp-ve-call').value.trim().toUpperCase();
    var pin = $('vp-ve-pin').value.trim();
    if (!/^[A-Z0-9]{1,2}[0-9][A-Z0-9]{1,4}$/.test(callSign)) { say(msg, 'Enter a valid callsign.', 'error'); $('vp-ve-call').focus(); return; }
    if (!$('vp-ve-name').value.trim()) { say(msg, 'Enter a name.', 'error'); $('vp-ve-name').focus(); return; }
    if (pin && !/^\d{4,12}$/.test(pin)) { say(msg, 'A PIN is 4 to 12 digits.', 'error'); $('vp-ve-pin').focus(); return; }
    var email = $('vp-ve-email').value.trim();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { say(msg, 'Check the email address.', 'error'); return; }
    var tg = $('vp-ve-telegram').value.trim();
    var ve = {
      call: callSign, name: $('vp-ve-name').value.trim(), role: $('vp-ve-role').value, status: $('vp-ve-status').value,
      vecs: Array.prototype.map.call(document.querySelectorAll('input[name="vp-ve-vec"]:checked'), function (c) { return c.value; }),
      expires: $('vp-ve-expires').value, tz: $('vp-ve-tz').value, phone: $('vp-ve-phone').value.trim(),
      email: email, telegram: tg && tg[0] !== '@' ? '@' + tg : tg, notes: $('vp-ve-notes').value.trim(),
      exception: !!($('vp-ve-exception') && $('vp-ve-exception').checked)
    };
    if (can('roles.manage') && $('vp-ve-rolechat') && !$('vp-ve-rolechat-row').hidden) ve.roleFollowsChats = $('vp-ve-rolechat').checked;
    say(msg, 'Saving…');
    call('manifest.save', { originalCall: editing, ve: ve, pin: pin || null }).then(function () {
      veDlg.close(); loadManifest();
    }).catch(function (err) { say(msg, err.message, 'error'); });
  });
  if ($('vp-ve-history')) $('vp-ve-history').addEventListener('click', function () {
    var c = editing; if (!c) return;
    call('history.list', { call: c }).then(function (res) {
      var h = res.history || [];
      var when = function (t) { var d = new Date(t); return isNaN(d) ? esc(t) : esc(d.toLocaleString()); };
      ask('Profile History: ' + c, h.length
        ? '<div class="vp-table-wrap"><table class="vp-table"><thead><tr><th scope="col">When</th><th scope="col">Field</th>' +
          '<th scope="col">Before</th><th scope="col">After</th><th scope="col">By</th></tr></thead><tbody>' +
          h.map(function (x) {
            return '<tr><td>' + when(x.at) + '</td><td>' + esc(x.field) + '</td><td>' + esc(x.old || '—') + '</td><td>' +
              esc(x['new'] || '—') + '</td><td>' + esc(x.by) + '</td></tr>';
          }).join('') + '</tbody></table></div>'
        : '<p>No changes recorded for ' + esc(c) + ' yet.</p>', 'Close', true);
    }).catch(function (err) { say($('vp-ve-status-msg'), err.message, 'error'); });
  });
  if ($('vp-ve-sendpin')) $('vp-ve-sendpin').addEventListener('click', function () {
    var c = editing, msg = $('vp-ve-status-msg'); if (!c) return;
    ask('Email a new PIN to ' + c + '?',
      '<p>A new PIN is made and emailed to the address on the VE Roster (or, for someone not on VE Roster, the email on this manifest). ' +
      'Their current PIN stops working. No one else sees the new PIN.</p>', 'Email New PIN'
    ).then(function (ok) {
      if (!ok) return;
      say(msg, 'Sending…');
      call('manifest.sendpin', { call: c }).then(function (res) {
        say(msg, 'A new PIN was emailed to ' + c + ' at ' + res.sentTo + '.', 'ok'); loadManifest();
      }).catch(function (err) { say(msg, err.message, 'error'); });
    });
  });
  $('vp-man-export').addEventListener('click', function () {
    var rows = [['Callsign', 'Name', 'Role', 'Status', 'Exception', 'VECs', 'Accreditation expires', 'Time zone', 'Phone', 'Email', 'Telegram', 'Sessions (90 days)', 'PIN set', 'Notes']];
    manifest.forEach(function (v) {
      rows.push([v.call, v.name, v.role, v.status, v.exception || '', (v.vecs || []).join('; '), v.expires, v.tz, v.phone, v.email, v.telegram, v.sessions90 || 0, v.hasPin ? 'Yes' : 'No', v.notes]);
    });
    download('PARC-VE-manifest-' + centralDate() + '.csv', csv(rows), 'text/csv');
  });

  /* ======================================================= ADMIN: page-out */
  var poForm = $('vp-po-form');
  $('vp-po-date').value = centralDate();
  function activeVes() { return manifest.filter(function (v) { return v.status === 'Active'; }); }
  function loadPageoutForm() {
    var p = manifest.length ? Promise.resolve() : call('manifest.list').then(function (r) { manifest = r.manifest || []; });
    p.then(function () {
      $('vp-po-recips').innerHTML = activeVes().map(function (v) {
        return '<label><input type="checkbox" name="vp-po-pick" value="' + esc(v.call) + '"> <span class="call">' +
          esc(v.call) + '</span> ' + esc(v.name) + ' ' + roleBadge(v.role) + '</label>';
      }).join('');
      poPreview();
    });
  }
  function poRecipients() {
    var aud = (poForm.querySelector('input[name="vp-po-aud"]:checked') || {}).value;
    if (aud === 'lead') return activeVes().filter(function (v) { return rank(v.role) >= 1; });
    if (aud === 'pick') {
      var picked = Array.prototype.map.call(poForm.querySelectorAll('input[name="vp-po-pick"]:checked'), function (c) { return c.value; });
      return activeVes().filter(function (v) { return picked.indexOf(v.call) >= 0; });
    }
    return activeVes();
  }
  /* The urgency decides the channels (owner, 2026-12-16), as Code.gs PAGEOUT_TIERS does:
     Routine: Telegram in the session's circle only. Help Needed: the session's circle and the red
     (PARC EXAM Communications) and white (PARC VE Team) circles, email, and the HoIP team page.
     Urgent: all of that and a text message. The boxes show it and cannot be changed. */
  var PO_TIERS = { Routine: ['telegram'], Soon: ['telegram', 'email', 'hoip'], Urgent: ['telegram', 'email', 'hoip', 'sms'] };
  function poChannels() { return (PO_TIERS[$('vp-po-urgency').value] || PO_TIERS.Routine).slice(); }
  function poTierBoxes() {
    var ch = poChannels();
    Array.prototype.forEach.call(poForm.querySelectorAll('input[name="vp-po-ch"]'), function (c) {
      c.checked = ch.indexOf(c.value) >= 0; c.disabled = true;
    });
  }
  function poCircles() { return $('vp-po-urgency').value === 'Routine' ? 'the session\'s Telegram circle' : 'the session\'s Telegram circle, PARC EXAM Communications and PARC VE Team'; }
  function poMessage() {
    var d = $('vp-po-date').value, t = $('vp-po-time').value;
    var when = d ? new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' }) : '(date)';
    var tm = t ? new Date('2000-01-01T' + t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : '(time)';
    var need = +$('vp-po-need').value || 1;
    var urg = $('vp-po-urgency').value;
    var lead = urg === 'Urgent' ? 'URGENT PARC VE PAGE-OUT' : urg === 'Soon' ? 'PARC VE page-out: HELP NEEDED, short-handed' : 'PARC VE page-out';
    var note = $('vp-po-note').value.trim();
    return lead + '\n' + when + ', ' + tm + ' Central\n' +
      'We need ' + need + ' VE' + (need === 1 ? '' : 's') + '.' + (note ? '\n' + note : '') +
      // Routine is a circle post only: there is no personal answer link to point to.
      (urg === 'Routine' ? '' : '\nAnswer with your link: I can cover / Can\'t make it') + '\n— ' + (me ? me.call : '') + ', PARC VE Team';
  }
  function poPreview() {
    poTierBoxes();
    $('vp-po-preview').textContent = poMessage();
    var r = poRecipients(), ch = poChannels();
    var reach = { email: 0, sms: 0 }, none = [];
    var personal = ch.indexOf('email') >= 0 || ch.indexOf('sms') >= 0;
    if (personal) r.forEach(function (v) {
      var any = false;
      if (ch.indexOf('email') >= 0 && v.email) { reach.email++; any = true; }
      if (ch.indexOf('sms') >= 0 && v.phone) { reach.sms++; any = true; }
      if (!any) none.push(v.call);
    });
    var parts = ['posted in ' + poCircles()];
    if (ch.indexOf('email') >= 0) parts.push('emailed to ' + reach.email + ' VE' + (reach.email === 1 ? '' : 's'));
    if (ch.indexOf('sms') >= 0) parts.push('texted to ' + reach.sms);
    if (ch.indexOf('hoip') >= 0) parts.push('the HoIP team page is called (/needves)');
    $('vp-po-count').textContent = 'This page-out is ' + parts.join('; ') + '.' +
      (personal ? ' Each VE is emailed or texted only if their notification settings accept ' + urgLabel($('vp-po-urgency').value) + '.' : '') +
      (none.length ? ' No email or phone for ' + none.join(', ') + '.' : '');
  }
  poForm.addEventListener('input', poPreview);
  poForm.addEventListener('change', function (e) {
    if (e.target.name === 'vp-po-aud') $('vp-po-recips').hidden = e.target.value !== 'pick';
    poPreview();
  });
  /* /needves: only here, Admins and up, after a confirmation (owner, 2026-12-07). */
  if ($('vp-nv-form')) {
    fillSelect($('vp-nv-slot'), SESSIONS.map(function (x) { return [x[0], sessionLabel(x[0])]; }));
    $('vp-nv-slot').value = defaultSlot();
    $('vp-nv-date').value = centralDate();
    $('vp-nv-form').addEventListener('submit', function (e) {
      e.preventDefault();
      var st = $('vp-nv-status'), d = $('vp-nv-date').value, sl = $('vp-nv-slot').value;
      if (!d || !sl) { say(st, 'Choose the date and session.', 'error'); return; }
      // The bot posts who sent it in the Overlords chat itself, so no second notice line here.
      ask('Are You Sure You Want to Send /needves?',
        '<p class="vp-abuse-note"><strong>Misuse of VE Page-Out can result in removal of your access to this function.</strong></p>' +
        '<p>The bot asks VEs to come help with <strong>' + esc(sessionLabel(sl)) + '</strong> on ' + esc(dayLabel(d, true)) +
        ' and posts the request in the PARC Overlords chat with your callsign. It cannot be recalled once sent.</p>', 'Send /needves').then(function (ok) {
        if (!ok) return;
        $('vp-nv-send').disabled = true; say(st, 'Sending…');
        call('alert.needves', { date: d, slot: sl }).then(function () {
          say(st, (DEMO ? 'Demo: ' : '') + '/needves sent for ' + sl + '. The bot is asking VEs to help.', 'ok');
        }).catch(function (err) { say(st, err.message, 'error'); })
          .then(function () { $('vp-nv-send').disabled = false; });
      });
    });
  }
  poForm.addEventListener('submit', function (e) {
    e.preventDefault();
    var st = $('vp-po-status'), r = poRecipients(), ch = poChannels();
    if (!$('vp-po-date').value || !$('vp-po-time').value) { say(st, 'Set the session date and time.', 'error'); return; }
    var personal = ch.indexOf('email') >= 0 || ch.indexOf('sms') >= 0;
    if (personal && !r.length) { say(st, 'Choose at least one VE.', 'error'); return; }
    say(st, '');
    confirmUse('Are You Sure You Want to Send This Page-Out?',
      '<p class="vp-abuse-note"><strong>Misuse of VE Page-Out can result in removal of your access to this function.</strong></p>' +
      '<p>' + esc(urgLabel($('vp-po-urgency').value)) + ': posted in ' + esc(poCircles()) +
        (personal ? '; ' + (ch.indexOf('sms') >= 0 ? 'emailed and texted' : 'emailed') + ' to <strong>' + r.length + ' VE' + (r.length === 1 ? '' : 's') + '</strong> whose notification settings accept it' : '') +
        (ch.indexOf('hoip') >= 0 ? '; and the HoIP team page is called (/needves)' : '') + '. Messages cannot be recalled once sent.</p>' +
      '<p class="vp-preview">' + esc(poMessage()) + '</p>', 'Send Page-Out'
    ).then(function (ok) {
      if (!ok) return;
      $('vp-po-send').disabled = true;
      say(st, 'Sending…');
      call('pageout.send', { pageout: {
        date: $('vp-po-date').value, time: $('vp-po-time').value, need: +$('vp-po-need').value || 1,
        urgency: $('vp-po-urgency').value, note: $('vp-po-note').value.trim(), message: poMessage(),
        channels: ch, recipients: r.map(function (v) { return v.call; })
      } }).then(function (res) {
        $('vp-po-send').disabled = false;
        say(st, (DEMO ? 'Demo: not actually sent. ' : '') + 'Page-out posted in ' + poCircles() +
          (personal ? '; reached ' + res.delivered + ' VE' + (res.delivered === 1 ? '' : 's') + ' by email or text' : '') +
          (res.teamPage ? '; the HoIP team page is being called' : '') +
          (res.skipped && res.skipped.length ? '. Not reached: ' + res.skipped.join(', ') : '.') +
          (res.byPreference && res.byPreference.length ? ' By their own notification settings: ' + res.byPreference.join(', ') + '.' : ''), 'ok');
        loadPageouts();
      }).catch(function (err) { $('vp-po-send').disabled = false; say(st, err.message, 'error'); });
    });
  });

  var pageouts = [];
  function loadPageouts() {
    return call('pageout.list').then(function (res) {
      pageouts = res.pageouts || [];
      $('vp-po-body').innerHTML = pageouts.length ? pageouts.map(function (p) {
        var resp = p.responses || {}, yes = 0, no = 0;
        Object.keys(resp).forEach(function (k) { if (resp[k] === 'yes') yes++; else if (resp[k] === 'no') no++; });
        var when = new Date(p.date + 'T12:00:00Z').toLocaleDateString([], { month: 'short', day: 'numeric', timeZone: 'UTC' });
        var tm = p.time ? new Date('2000-01-01T' + p.time).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : '';
        return '<tr><td class="num">' + esc(localWhen(p.sent)) + '</td>' +
          '<td>' + esc(when + ' ' + tm) + (p.urgency === 'Urgent' ? ' ' + pill('Urgent', 'fail') : p.urgency === 'Soon' ? ' ' + pill('Help Needed', 'soon') : '') + '</td>' +
          '<td class="num">' + esc(p.need) + '</td>' +
          '<td class="num">' + (p.recipients || []).length + '</td>' +
          '<td class="num">' + (yes >= p.need ? pill(yes + ' ✓', 'yes') : yes) + '</td>' +
          '<td class="num">' + no + '</td>' +
          '<td class="actions"><button type="button" class="btn" data-po="' + esc(p.id) + '">Details</button></td></tr>';
      }).join('') : '<tr><td colspan="7"><p class="vp-empty">No page-outs yet.</p></td></tr>';
    }).catch(function (err) { $('vp-po-body').innerHTML = '<tr><td colspan="7"><p class="vp-empty">' + esc(err.message) + '</p></td></tr>'; });
  }
  $('vp-po-refresh').addEventListener('click', loadPageouts);
  $('vp-po-body').addEventListener('click', function (e) {
    var b = e.target.closest('[data-po]'); if (!b) return;
    var p = pageouts.filter(function (x) { return x.id === b.getAttribute('data-po'); })[0]; if (!p) return;
    var resp = p.responses || {};
    var name = function (c) { var v = manifest.filter(function (x) { return x.call === c; })[0]; return v ? v.name : ''; };
    var list = function (kind) {
      var l = (p.recipients || []).filter(function (c) { return kind ? resp[c] === kind : !resp[c]; });
      return l.length ? '<ul>' + l.map(function (c) { return '<li><strong class="call">' + esc(c) + '</strong> ' + esc(name(c)) + '</li>'; }).join('') + '</ul>' : '<p class="dash-hint">None</p>';
    };
    ask('Page-out: ' + p.date + ' ' + (p.time || ''),
      '<p class="dash-hint">Sent ' + esc(localWhen(p.sent)) + ' by ' + esc(p.by) + ' via ' + esc((p.channels || []).join(', ')) + '</p>' +
      '<h3>Can cover</h3>' + list('yes') + '<h3>Can\'t make it</h3>' + list('no') + '<h3>No answer yet</h3>' + list(null),
      'Close', true);
  });


  /* ======================================= ADMIN: everything on an applicant */
  function openFull(bookingId, name) {
    var dlg = $('vp-full');
    $('vp-full-h').textContent = name || 'Applicant';
    ['vp-full-record', 'vp-full-exams', 'vp-full-crew', 'vp-full-notes'].forEach(function (id) { $(id).innerHTML = ''; });
    say($('vp-full-status'), 'Loading…');
    if (!dlg.open) dlg.showModal();
    call('applicant.full', { bookingId: bookingId || '', name: name || '' }).then(function (res) {
      say($('vp-full-status'), '');
      var rec = res.record || [];
      $('vp-full-record').innerHTML = rec.length ? rec.map(function (f) {
        return '<dt>' + esc(f[0]) + '</dt><dd>' + (esc(f[1]) || '<span class="dash-tag">blank</span>') + '</dd>';
      }).join('') : '<dt>Booking</dt><dd>No booking found for this name. Walk-in or booked elsewhere.</dd>';
      var ex = res.exams || [];
      $('vp-full-exams').innerHTML = ex.length ? ex.map(function (r) {
        return '<tr><td class="num">' + esc(r.date) + '</td><td class="vp-code-tag">' + esc(r.slot || '') + '</td><td>' + examBadges([r.exam]) + '</td>' +
          '<td><span class="call">' + esc(r.ve || '—') + '</span><span class="vp-sub vp-code-tag">' + esc(r.room || '') + '</span></td>' +
          '<td class="num">' + (r.elapsed == null ? '—' : fmtDur(r.elapsed)) + '</td>' +
          '<td class="num">' + (r.score == null ? '—' : r.score + '/' + r.out) + '</td>' +
          '<td>' + (r.passed === true ? pill('Pass', 'pass') : r.passed === false ? pill('Not passed', 'fail') : '—') + '</td>' +
          '<td>' + esc(r.sq ? sqText(r.sq) : '—') + '</td><td class="num">' + esc(ageOut(r.age)) + '</td><td>' + esc(r.status) + '</td></tr>';
      }).join('') : '<tr><td colspan="10"><p class="vp-empty">No exams recorded yet.</p></td></tr>';
      var crew = res.crew || [];
      $('vp-full-crew').innerHTML = crew.length ? crew.map(function (c) {
        var ev = (c.events || []).map(function (x) { return 'left ' + utcTime(x.out) + 'Z' + (x.back ? ', back ' + utcTime(x.back) + 'Z' : ''); }).join('; ');
        return '<li><strong class="call">' + esc(c.call) + '</strong> ' + esc(c.name || '') + ' · ' + esc(funcWithSign(c.func, c.sign) || '—') +
          ((c.loads || []).length ? ' · loaded ' + esc(c.loads.map(function (t) { return centralClock(t); }).join(', ')) + ' CT' : '') +
          ' · ' + esc(c.room || '') + (c.date ? ' · ' + esc(c.date) : '') + (ev ? ' · <span class="vp-left">' + esc(ev) + '</span>' : '') + '</li>';
      }).join('') : '<li class="vp-empty">No VEs recorded.</li>';
      $('vp-full-notes').innerHTML = obsHtml(res.notes || []);
    }).catch(function (err) { say($('vp-full-status'), err.message, 'error'); });
  }
  $('vp-full-close').addEventListener('click', function () { $('vp-full').close(); });
  $('vp-info-full').addEventListener('click', function () { openFull(ws.bookingId, el.applicant.value.trim()); });
  $('vp-crew-full').addEventListener('click', function () { if (crewRow) openFull(crewRow.bookingId, crewRow.applicant); });

  /* ========================================================= Activity Log */
  var activity = [];
  $('vp-act-from').value = centralDate();
  $('vp-act-to').value = centralDate();
  function loadActivity() {
    var sync = $('vp-act-sync');
    say(sync, 'Loading…');
    return call('activity.list', { from: $('vp-act-from').value, to: $('vp-act-to').value }).then(function (res) {
      activity = res.log || [];
      var ves = {};
      activity.forEach(function (x) { ves[x.call] = x.name; });
      var sel = $('vp-act-ve'), keep = sel.value;
      fillSelect(sel, Object.keys(ves).sort().map(function (c) { return [c, c + ' ' + (ves[c] || '')]; }), 'Everyone');
      sel.value = keep;
      renderActivity();
      say(sync, 'Updated ' + new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }), 'ok');
    }).catch(function (err) { say(sync, err.message, 'error'); });
  }
  function activityRows() {
    var ve = $('vp-act-ve').value, q = $('vp-act-q').value.trim().toLowerCase();
    return activity.filter(function (x) {
      if (ve && x.call !== ve) return false;
      if (q && [x.call, x.name, x.role, x.what, x.details].join(' ').toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
  }
  function renderActivity() {
    var rows = activityRows();
    $('vp-act-tag').textContent = rows.length + ' of ' + activity.length + ' entries';
    $('vp-act-body').innerHTML = rows.length ? rows.map(function (x) {
      var when = new Date(x.at).toLocaleString('en-US', { timeZone: CENTRAL, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit' });
      return '<tr><td data-label="When" class="num">' + esc(when) + '</td>' +
        '<td data-label="VE"><span class="call">' + esc(x.call) + '</span><span class="vp-sub">' + esc(x.name || '') + '</span></td>' +
        '<td data-label="Role">' + roleBadge(x.role || 'VE') + '</td>' +
        '<td data-label="What"><strong>' + esc(x.what || x.action) + '</strong></td>' +
        '<td data-label="Details">' + esc(x.details || '') + '</td></tr>';
    }).join('') : '<tr><td colspan="5"><p class="vp-empty">Nothing recorded for these dates.</p></td></tr>';
  }
  ['vp-act-from', 'vp-act-to'].forEach(function (id) { $(id).addEventListener('change', loadActivity); });
  $('vp-act-ve').addEventListener('change', renderActivity);
  $('vp-act-q').addEventListener('input', renderActivity);
  $('vp-act-refresh').addEventListener('click', loadActivity);
  $('vp-act-export').addEventListener('click', function () {
    var rows = [['When (UTC)', 'Callsign', 'Name', 'Role', 'Action', 'What', 'Details']];
    activityRows().forEach(function (x) { rows.push([x.at, x.call, x.name, x.role, x.action, x.what, x.details]); });
    download('PARC-activity-' + $('vp-act-from').value + '-to-' + $('vp-act-to').value + '.csv', csv(rows), 'text/csv');
  });

  /* ============================================= Overlord: History (read only) */
  var hisList = [];
  var HIS_SOURCE = { note: 'Exam Note', activity: 'Portal Activity', profile: 'VE Profile Change', sheet: 'Applicant Sheet (Bot)' };
  $('vp-his-from').value = addDays(centralDate(), -6);
  $('vp-his-to').value = centralDate();
  function loadHistory() {
    var sync = $('vp-his-sync');
    say(sync, 'Loading…');
    return call('overlord.history', { from: $('vp-his-from').value, to: $('vp-his-to').value }).then(function (res) {
      hisList = res.entries || [];
      var who = {};
      hisList.forEach(function (x) { if (x.call) who[x.call] = who[x.call] || x.name || ''; });
      var sel = $('vp-his-ve'), keep = sel.value;
      fillSelect(sel, Object.keys(who).sort().map(function (c) { return [c, c + (who[c] ? ' ' + who[c] : '')]; }), 'Everyone');
      sel.value = keep;
      renderHistory();
      say(sync, 'Updated ' + new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }), 'ok');
    }).catch(function (err) { say(sync, err.message, 'error'); });
  }
  function historyRows() {
    var src = $('vp-his-src').value, ve = $('vp-his-ve').value, q = $('vp-his-q').value.trim().toLowerCase();
    return hisList.filter(function (x) {
      if (src && x.source !== src) return false;
      if (ve && x.call !== ve) return false;
      if (q && [x.call, x.name, x.role, x.what, x.details, x.where].join(' ').toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
  }
  function renderHistory() {
    var rows = historyRows();
    $('vp-his-tag').textContent = rows.length + ' of ' + hisList.length + ' entries';
    $('vp-his-body').innerHTML = rows.length ? rows.map(function (x) {
      var when = new Date(x.at).toLocaleString('en-US', { timeZone: CENTRAL, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
      return '<tr class="vp-his--' + esc(x.source) + '"><td data-label="When" class="num">' + esc(when) + '</td>' +
        '<td data-label="Record"><span class="vp-his-src">' + esc(HIS_SOURCE[x.source] || x.source) + '</span></td>' +
        '<td data-label="By"><span class="call">' + esc(x.call || '—') + '</span><span class="vp-sub">' + esc([x.name, x.role].filter(Boolean).join(' · ')) + '</span></td>' +
        '<td data-label="What"><strong>' + esc(x.what || '') + '</strong>' + (x.where ? '<span class="vp-sub">' + esc(x.where) + '</span>' : '') + '</td>' +
        '<td data-label="Details">' + esc(x.details || '') + '</td></tr>';
    }).join('') : '<tr><td colspan="5"><p class="vp-empty">Nothing recorded for these dates.</p></td></tr>';
  }
  ['vp-his-from', 'vp-his-to'].forEach(function (id) { $(id).addEventListener('change', loadHistory); });
  ['vp-his-src', 'vp-his-ve'].forEach(function (id) { $(id).addEventListener('change', renderHistory); });
  $('vp-his-q').addEventListener('input', renderHistory);
  $('vp-his-refresh').addEventListener('click', loadHistory);
  $('vp-his-export').addEventListener('click', function () {
    var rows = [['When (UTC)', 'Record', 'Callsign', 'Name', 'Role', 'What', 'Session', 'Details']];
    historyRows().forEach(function (x) { rows.push([x.at, HIS_SOURCE[x.source] || x.source, x.call, x.name, x.role || '', x.what, x.where || '', x.details]); });
    download('PARC-history-' + $('vp-his-from').value + '-to-' + $('vp-his-to').value + '.csv', csv(rows), 'text/csv');
  });

  /* ----------------------------------------------------------------- start */
  setInterval(tick, 1000);
  tick();
  if (DEMO || token) {
    call('me').then(function (res) {
      me = res.user; showSignedIn(); flush();
      if (ws.defaultsDay !== centralDate(new Date(nowMs()))) loginDefaults();   // first visit of a new day
    })
      .catch(function (err) { if (err.code !== 'auth') showSignIn(err.message); });
  } else {
    showSignIn();
  }
})();
