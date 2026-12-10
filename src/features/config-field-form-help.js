/*** CONFIG FIELD FORM HELP — instructions on "Add INSTALL_config field" ***/
/**
 * view_4017, the "Add INSTALL_config field" form on Manage Config Fields (scene_1343).
 * Each record is one question on an install item's Configuration panel
 * (deliverables-worksheet.js, deploy pages view_4093 / view_4056) and, when
 * flagged, on the customer questionnaire (customer-questionnaire.js, view_4031).
 * The hints below describe what those two modules actually do with each column —
 * keep them in step when either module changes.
 *
 * Adds: a "How this form works" panel above the form, a hint under every input,
 * and live checks — the storage key a blank SYS_key will get, a malformed key,
 * a preview of the parsed choices, choices on a type that ignores them, a
 * default that is not one of the choices.
 */
(function () {
  'use strict';

  var CONFIG = {
    views: ['view_4017'],
    f: {
      schema: 'field_2924', key: 'field_2925', label: 'field_2922', type: 'field_2923',
      choices: 'field_2929', required: 'field_2926', sort: 'field_2927', def: 'field_2931',
      active: 'field_2928', questionnaire: 'field_2933', sub: 'field_2989', tooltip: 'field_2938'
    }
  };
  var P = 'scw-cfh';
  var STYLE_ID = P + '-css';
  var F = CONFIG.f;

  var HINTS = {};
  HINTS[F.schema] = 'Which kind of item gets this question. An install item shows the questions of its own ' +
    'Deliverables Schema (set from its product), e.g. every camera on "IP Cameras".';
  HINTS[F.key] = 'The name the answer is saved under (lowercase letters, numbers and _, e.g. <code>osd_text</code>). ' +
    'Leave it blank and it is made from the label. It must be unique within the schema. ' +
    '<b>Do not change it once answers exist</b>: old answers stay under the old key and the question shows empty.';
  HINTS[F.label] = 'The question exactly as people see it, e.g. "OSD text" or "Recording schedule".';
  HINTS[F.type] = '<b>Short text</b> one line · <b>Long Text / Paragraph</b> a multi-line box · ' +
    '<b>Single Select</b> a dropdown, pick one · <b>Multi Select</b> buttons, pick any number · ' +
    '<b>yes-no</b> Yes / No · <b>Checkbox</b> same as yes-no · <b>number</b> digits only · <b>Date</b> a date picker.';
  HINTS[F.choices] = 'Only for <b>Single Select</b> and <b>Multi Select</b>. <b>One choice per line</b> ' +
    '(press Enter between them). No commas, no bullets. Spaces at the ends and blank lines are dropped. ' +
    'The text of the choice is what gets saved, so renaming a choice later leaves earlier answers on the old wording.';
  HINTS[F.required] = 'Yes puts a red * after the label. It is a marker only: nothing stops a save with it blank.';
  HINTS[F.sort] = 'Position in the list: lower numbers first, ties in label order. Leave gaps (10, 20, 30) ' +
    'so a question can be slotted in later without renumbering.';
  HINTS[F.def] = 'Pre-filled when an item has no answer yet; once anyone saves, their answer wins. Plain text, or ' +
    '<code>{field_####}</code> to copy a value from the install item (e.g. its label). ' +
    'Select types: one choice, typed exactly as in the list. yes-no: Yes or No. Date: YYYY-MM-DD.';
  HINTS[F.active] = 'No hides the question everywhere without deleting any answers. Use this instead of deleting a field.';
  HINTS[F.questionnaire] = 'Yes also asks this question on the customer questionnaire. ' +
    'No keeps it for SCW and the sub on the deployment pages only.';
  HINTS[F.sub] = 'Not used yet: the sub\'s deployment dashboard shows every active question, whatever this says.';
  HINTS[F.tooltip] = 'A sentence explaining the question. It shows in the "field guide" at the top of the customer ' +
    'questionnaire. It does not show on the deployment pages yet.';

  var SELECT_TYPES = { 'single select': 1, 'multi select': 1 };
  var CHOICES_PLACEHOLDER = 'Type one choice per line, for example:\n' +
    'Continuous\nMotion only\nScheduled\n\n' +
    'Press Enter between choices. No commas, no bullets.';

  function injectCss() {
    if (document.getElementById(STYLE_ID)) return;
    var css = [
      '.' + P + '-guide{border:1px solid #cbd5e1;border-left:4px solid #1e3a5f;border-radius:6px;background:#f8fafc;',
      '  padding:10px 14px;margin:0 0 16px;font-size:13px;line-height:1.5;color:#1f2937;max-width:1100px}',
      '.' + P + '-guide summary{cursor:pointer;font-weight:600;color:#1e3a5f}',
      '.' + P + '-guide ol{margin:8px 0 4px 18px;padding:0}',
      '.' + P + '-guide li{margin:3px 0}',
      '.' + P + '-guide pre{background:#fff;border:1px solid #e2e8f0;border-radius:4px;padding:6px 10px;margin:6px 0;font-size:12px}',
      '.' + P + '-hint{font-size:12px;line-height:1.45;color:#475569;margin:4px 0 2px;max-width:1100px}',
      '.' + P + '-hint code,.' + P + '-guide code{background:#eef2f7;border-radius:3px;padding:0 4px;font-size:11.5px}',
      '.' + P + '-live{font-size:12px;margin:4px 0 2px;color:#1e3a5f}',
      '.' + P + '-live:empty{display:none}',
      '.' + P + '-warn{color:#b45309}',
      '.' + P + '-chips{display:flex;flex-wrap:wrap;gap:4px;margin-top:4px}',
      '.' + P + '-chip{border:1px solid #94a3b8;border-radius:999px;padding:1px 9px;background:#fff;font-size:11.5px}',
      '.' + P + '-dim{opacity:.45}',
      '.' + P + '-choices-box::placeholder{color:#94a3b8;opacity:1;font-style:italic}'
    ].join('\n');
    var s = document.createElement('style');
    s.id = STYLE_ID;
    s.textContent = css;
    document.head.appendChild(s);
  }

  function slug(s) {
    return String(s == null ? '' : s).toLowerCase().trim()
      .replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  }
  function parseChoices(v) {
    return String(v == null ? '' : v).split(/\r?\n/).map(function (s) { return s.trim(); }).filter(Boolean);
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function guideHtml() {
    return '<details class="' + P + '-guide" open>' +
      '<summary>How this form works</summary>' +
      '<ol>' +
      '<li>Each record is <b>one question</b> on the Configuration panel of an install item (deploy page), ' +
      'shown on every item whose Deliverables Schema matches.</li>' +
      '<li>Pick the schema, write the question (<b>INPUT_label</b>), pick the <b>INPUT_type</b>.</li>' +
      '<li>For <b>Single Select</b> or <b>Multi Select</b>, type the choices <b>one per line</b>:' +
      '<pre>Continuous\nMotion only\nScheduled</pre>' +
      'not "Continuous, Motion only, Scheduled" (that is one choice with commas in it).</li>' +
      '<li><b>INPUT_sort order</b> places it; <b>FLAG_included on questionnaire</b> also asks the customer.</li>' +
      '<li>To retire a question set <b>INPUT_active</b> to No. Deleting it also works, but Active = No keeps the record to look back at.</li>' +
      '</ol></details>';
  }

  function wrapOf(view, fk) {
    return view.querySelector('#kn-input-' + fk);
  }
  function inputOf(view, fk) {
    var w = wrapOf(view, fk);
    return w ? w.querySelector('select, textarea, input:not([type=hidden])') : null;
  }
  function addHint(view, fk) {
    var w = wrapOf(view, fk);
    if (!w || w.querySelector('.' + P + '-hint')) return;
    var h = document.createElement('div');
    h.className = P + '-hint';
    h.innerHTML = HINTS[fk];
    w.appendChild(h);
    var live = document.createElement('div');
    live.className = P + '-live';
    live.setAttribute('data-' + P + '-live', fk);
    w.appendChild(live);
  }
  function setLive(view, fk, html) {
    var el = view.querySelector('[data-' + P + '-live="' + fk + '"]');
    if (el && el.innerHTML !== html) el.innerHTML = html;
  }

  function typeOf(view) {
    var el = inputOf(view, F.type);
    var v = el ? (el.value || '') : '';
    // Knack's empty option ("Select...") has a blank value: nothing chosen yet.
    if (!v || v === 'kn-blank') return '';
    if (el && el.tagName === 'SELECT' && el.selectedIndex >= 0 && el.options[el.selectedIndex]) {
      v = el.options[el.selectedIndex].text || v;
    }
    return String(v).trim().toLowerCase();
  }

  function refresh(view) {
    var keyEl = inputOf(view, F.key), labelEl = inputOf(view, F.label);
    var choicesEl = inputOf(view, F.choices), defEl = inputOf(view, F.def);
    var type = typeOf(view);
    var isSelect = !!SELECT_TYPES[type];

    // SYS_key
    var key = keyEl ? keyEl.value.trim() : '';
    var label = labelEl ? labelEl.value : '';
    if (key && !/^[a-z0-9_]+$/.test(key)) {
      setLive(view, F.key, '<span class="' + P + '-warn">Use lowercase letters, numbers and _ only. ' +
        'Suggested: <code>' + esc(slug(key)) + '</code></span>');
    } else if (!key && slug(label)) {
      setLive(view, F.key, 'Blank: the answer will be saved as <code>' + esc(slug(label)) + '</code>.');
    } else {
      setLive(view, F.key, '');
    }

    // INPUT_type
    setLive(view, F.type, type === 'checkbox' ? 'Checkbox shows as a Yes / No dropdown.' : '');

    // INPUT_choices
    var choices = choicesEl ? parseChoices(choicesEl.value) : [];
    var cw = wrapOf(view, F.choices);
    if (cw) cw.classList.toggle(P + '-dim', !!type && !isSelect && !choices.length);
    // Instructions inside the box, only for the select types: grayed placeholder text that
    // goes away as soon as anything is typed (and comes back if the box is emptied).
    if (choicesEl && 'placeholder' in choicesEl) {
      choicesEl.classList.add(P + '-choices-box');
      var ph = isSelect ? CHOICES_PLACEHOLDER : '';
      if (choicesEl.placeholder !== ph) choicesEl.placeholder = ph;
    }
    var html = '';
    if (choices.length && !isSelect && type) {
      html = '<span class="' + P + '-warn">These choices are ignored: only Single Select and Multi Select use them.</span>';
    } else if (isSelect && !choices.length) {
      html = '<span class="' + P + '-warn">A select question needs at least one choice.</span>';
    } else if (choices.length) {
      var comma = choices.length === 1 && choices[0].indexOf(',') !== -1;
      html = (comma ? '<span class="' + P + '-warn">That is ONE choice with commas in it. Put each choice on its own line.</span>'
                    : choices.length + ' choice' + (choices.length === 1 ? '' : 's') + ':') +
        '<div class="' + P + '-chips">' + choices.map(function (c) {
          return '<span class="' + P + '-chip">' + esc(c) + '</span>';
        }).join('') + '</div>';
    }
    setLive(view, F.choices, html);

    // INPUT_default value
    var def = defEl ? defEl.value.trim() : '';
    var dHtml = '';
    if (def && isSelect && choices.length && !/^\{\w+\}$/.test(def) && choices.indexOf(def) === -1) {
      dHtml = '<span class="' + P + '-warn">"' + esc(def) + '" is not one of the choices, so nothing will be pre-selected.</span>';
    } else if (def && (type === 'yes-no' || type === 'checkbox') && !/^(yes|no)$/i.test(def)) {
      dHtml = '<span class="' + P + '-warn">Use Yes or No.</span>';
    } else if (def && type === 'number' && isNaN(Number(def)) && !/^\{\w+\}$/.test(def)) {
      dHtml = '<span class="' + P + '-warn">Use a number.</span>';
    }
    setLive(view, F.def, dHtml);
  }

  function enhance(viewId) {
    var view = document.getElementById(viewId);
    if (!view) return;
    injectCss();
    var form = view.querySelector('form') || view;
    if (!view.querySelector('.' + P + '-guide')) {
      var g = document.createElement('div');
      g.innerHTML = guideHtml();
      form.parentNode.insertBefore(g.firstChild, form);
    }
    Object.keys(HINTS).forEach(function (fk) { addHint(view, fk); });
    if (!view.getAttribute('data-' + P + '-bound')) {
      view.setAttribute('data-' + P + '-bound', '1');
      var onChange = function () { refresh(view); };
      view.addEventListener('input', onChange, true);
      view.addEventListener('change', onChange, true);
    }
    refresh(view);
  }

  CONFIG.views.forEach(function (viewId) {
    if (window.SCW && typeof SCW.onViewRender === 'function') {
      SCW.onViewRender(viewId, function () { enhance(viewId); }, 'scwConfigFieldHelp');
    } else if (window.$) {
      $(document).off('knack-view-render.' + viewId + '.scwConfigFieldHelp')
        .on('knack-view-render.' + viewId + '.scwConfigFieldHelp', function () { enhance(viewId); });
    }
  });

  window.SCW = window.SCW || {};
  SCW.configFieldHelp = { enhance: enhance, _hints: HINTS };
})();
