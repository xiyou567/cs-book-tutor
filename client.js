/* CS Book Tutor — Web Client panel.
 *
 * The Host owns SQLite, parsing, planning and tools. This panel is a thin,
 * theme-native surface over the same local HTTP API used by the user actions.
 */
window.__ModuleLoader__.load({
  id: 'cs-book-tutor',
  factory(require) {
    const React = require('react')
    const ReactDOM = require('react-dom')
    const h = React.createElement
    const { useState, useEffect, useMemo, useRef, useCallback } = React
    const API = '/cs-book-tutor/api'

    function apiToken() {
      try {
        return window.__CS_BOOK_TUTOR_TOKEN__ || ''
      } catch {
        return ''
      }
    }

    function withToken(url) {
      const token = apiToken()
      if (!token || !url) return url
      return `${url}${url.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}`
    }

    const CSS = `
.cbt-backdrop{position:fixed;inset:0;z-index:1200;background:var(--dsw-alias-bg-mask-2,rgba(0,0,0,.55));display:flex;align-items:center;justify-content:center;padding:22px;font-family:inherit;color:var(--dsw-alias-label-primary,#e8edf7)}
.cbt-modal{width:min(1220px,97vw);height:min(840px,94vh);background:var(--dsw-alias-bg-layer-1,#10151f);border:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.12));border-radius:18px;box-shadow:0 28px 90px rgba(0,0,0,.55);display:flex;flex-direction:column;overflow:hidden;font-size:14px;--cbt-accent:#5b8def;--cbt-accent-2:#8b5cf6;--cbt-success:#45c088;--cbt-warn:#e6a23c;--cbt-danger:#ef6b6b;--cbt-grad-primary:linear-gradient(90deg,#2f6feb,#8b5cf6);--cbt-grad-success:linear-gradient(90deg,#45c088,#6ee7b7);--cbt-grad-cover:linear-gradient(145deg,#2f6feb,#6d4aff);--cbt-grad-week:linear-gradient(180deg,#5b8def,#3f5fbf);--cbt-glow:rgba(47,111,235,.3);--cbt-hero-bg:linear-gradient(135deg,rgba(47,111,235,.22),rgba(109,74,255,.22));--cbt-heat-1:rgba(69,192,136,.28);--cbt-heat-2:rgba(69,192,136,.48);--cbt-heat-3:rgba(69,192,136,.72);--cbt-heat-4:#45c088;--cbt-node-mastered-bg:rgba(69,192,136,.16);--cbt-node-mastered-border:rgba(69,192,136,.65);--cbt-node-learning-bg:rgba(230,162,60,.15);--cbt-node-learning-border:rgba(230,162,60,.6);--cbt-node-idle:var(--dsw-alias-bg-layer-2,#151b26);--cbt-node-edge:var(--dsw-alias-border-l3,rgba(255,255,255,.28));color-scheme:dark}
.cbt-head{display:flex;align-items:center;gap:12px;padding:14px 104px 14px 18px;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.1));background:var(--dsw-alias-bg-layer-2,#151b26);flex:0 0 auto}
.cbt-headsep{width:1px;height:20px;background:var(--dsw-alias-border-l1,rgba(255,255,255,.12));margin:0 3px}
.cbt-close{min-width:48px;justify-content:center}
.cbt-logo{width:34px;height:34px;border-radius:10px;display:flex;align-items:center;justify-content:center;background:var(--cbt-grad-cover);color:white;flex:0 0 auto;box-shadow:0 4px 16px var(--cbt-glow)}
.cbt-title{font-size:16px;font-weight:700;letter-spacing:.2px}
.cbt-sub{font-size:12px;color:var(--dsw-alias-label-tertiary,#8d99ab);margin-top:2px}
.cbt-spacer{flex:1}
.cbt-iconbtn{width:32px;height:32px;border:0;border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary,#b6c0cf);cursor:pointer;display:flex;align-items:center;justify-content:center}
.cbt-iconbtn:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(255,255,255,.08))}
.cbt-body{display:flex;flex:1;min-height:0}
.cbt-side{width:230px;flex:0 0 auto;border-right:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.1));padding:12px;overflow:auto;background:var(--dsw-alias-bg-layer-1,#10151f)}
.cbt-sidehead{display:flex;align-items:center;justify-content:space-between;padding:4px 6px 10px;font-size:11.5px;color:var(--dsw-alias-label-tertiary,#8d99ab);text-transform:uppercase;letter-spacing:.08em}
.cbt-bookcard{width:100%;text-align:left;border:1px solid transparent;background:transparent;border-radius:10px;padding:9px;cursor:pointer;display:flex;gap:9px;align-items:flex-start;color:inherit;margin-bottom:6px}
.cbt-bookcard:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(255,255,255,.06))}
.cbt-bookcard.on{background:var(--dsw-alias-interactive-bg-hover-accent,rgba(47,111,235,.16));border-color:var(--dsw-alias-border-selected,rgba(47,111,235,.5))}
.cbt-mini{width:34px;height:45px;border-radius:5px;background:var(--cbt-grad-cover);flex:0 0 auto;display:flex;align-items:center;justify-content:center;color:#fff;font-size:13px;font-weight:700}
.cbt-bookname{font-size:13px;font-weight:650;line-height:1.35;max-height:2.7em;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.cbt-bookmeta{font-size:11px;color:var(--dsw-alias-label-tertiary,#8d99ab);margin-top:4px;display:flex;gap:6px;align-items:center;flex-wrap:wrap}
.cbt-tinybar{height:3px;border-radius:3px;background:var(--dsw-alias-bg-layer-3,#202838);overflow:hidden;margin-top:6px}
.cbt-tinybar>i{display:block;height:100%;background:var(--cbt-accent);border-radius:3px}
.cbt-main{flex:1;min-width:0;display:flex;flex-direction:column;background:var(--dsw-alias-bg-layer-1,#10151f)}
.cbt-tabs{display:flex;gap:4px;padding:10px 16px 0;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.1));flex:0 0 auto;overflow:auto}
.cbt-tab{border:0;background:transparent;color:var(--dsw-alias-label-tertiary,#8d99ab);padding:8px 12px 10px;font-size:13px;font-weight:650;cursor:pointer;border-bottom:2px solid transparent;white-space:nowrap}
.cbt-tab.on{color:var(--dsw-alias-label-primary,#e8edf7);border-bottom-color:var(--dsw-alias-brand-primary,#5b8def)}
.cbt-scroll{overflow:auto;padding:18px;flex:1;min-height:0}
.cbt-empty{height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;gap:14px;padding:30px}
.cbt-emptyicon{width:74px;height:74px;border-radius:22px;background:var(--cbt-hero-bg);border:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.12));display:flex;align-items:center;justify-content:center;color:var(--cbt-accent)}
.cbt-empty h2{margin:0;font-size:20px}
.cbt-empty p{margin:0;max-width:540px;color:var(--dsw-alias-label-secondary,#b6c0cf);font-size:13px;line-height:1.7}
.cbt-drop{border:1.5px dashed var(--dsw-alias-border-l3,rgba(255,255,255,.22));border-radius:14px;padding:26px 34px;background:var(--dsw-alias-bg-layer-2,#151b26);cursor:pointer;min-width:360px;transition:.15s}
.cbt-drop.over{border-color:var(--dsw-alias-brand-primary,#5b8def);background:var(--dsw-alias-interactive-bg-hover-accent,rgba(47,111,235,.12))}
.cbt-drop b{display:block;font-size:13px;margin-bottom:6px}
.cbt-drop span{font-size:12px;color:var(--dsw-alias-label-tertiary,#8d99ab)}
.cbt-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.cbt-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px}
.cbt-card{background:var(--dsw-alias-card-fill,#161d29);border:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.1));border-radius:12px;padding:13px 14px;min-width:0}
.cbt-card.click{cursor:pointer}
.cbt-card.click:hover{border-color:var(--dsw-alias-border-l3,rgba(255,255,255,.25));background:var(--dsw-alias-card-fill-hover,#1b2432)}
button.cbt-card{width:100%;font:inherit;color:inherit;text-align:left}
.cbt-k{font-size:11px;color:var(--dsw-alias-label-tertiary,#8d99ab);letter-spacing:.04em;margin-bottom:6px}
.cbt-v{font-size:20px;font-weight:750;line-height:1.15}
.cbt-v small{font-size:11px;font-weight:500;color:var(--dsw-alias-label-tertiary,#8d99ab);margin-left:3px}
.cbt-subtle{font-size:12px;color:var(--dsw-alias-label-tertiary,#8d99ab);line-height:1.55}
.cbt-h{display:flex;align-items:center;gap:12px;margin-bottom:14px}
.cbt-cover{width:64px;height:86px;border-radius:8px;background:var(--cbt-grad-cover);display:flex;align-items:center;justify-content:center;color:white;font-size:24px;font-weight:800;box-shadow:0 8px 26px var(--cbt-glow);flex:0 0 auto}
.cbt-h1{font-size:22px;font-weight:750;line-height:1.2;margin:0 0 5px}
.cbt-meta{font-size:12px;color:var(--dsw-alias-label-tertiary,#8d99ab);display:flex;gap:10px;flex-wrap:wrap}
.cbt-pill{display:inline-flex;align-items:center;gap:5px;border:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.12));border-radius:999px;padding:3px 8px;font-size:11px;color:var(--dsw-alias-label-secondary,#b6c0cf);background:var(--dsw-alias-bg-layer-2,#151b26);white-space:nowrap}
.cbt-pill.good{color:var(--dsw-alias-state-success-primary,#45c088);border-color:rgba(69,192,136,.35);background:rgba(69,192,136,.1)}
.cbt-pill.warn{color:var(--dsw-alias-state-warn-primary,#e6a23c);border-color:rgba(230,162,60,.35);background:rgba(230,162,60,.1)}
.cbt-pill.bad{color:var(--dsw-alias-state-error-primary,#ef6b6b);border-color:rgba(239,107,107,.35);background:rgba(239,107,107,.1)}
.cbt-btn{border:0;border-radius:9px;padding:8px 13px;font-size:12.5px;font-weight:650;cursor:pointer;display:inline-flex;align-items:center;gap:6px;background:var(--dsw-alias-button-primary-fill,#3f7df0);color:var(--dsw-alias-label-primary-inverted,#fff);font-family:inherit;white-space:nowrap}
.cbt-btn:hover{background:var(--dsw-alias-button-primary-hover,#508cf5)}
.cbt-btn:disabled{opacity:.5;cursor:not-allowed}
.cbt-btn.sec{background:var(--dsw-alias-button-ghost-active-fill,rgba(255,255,255,.07));color:var(--dsw-alias-label-primary,#e8edf7);border:1px solid var(--dsw-alias-border-l2,rgba(255,255,255,.16))}
.cbt-btn.sec:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(255,255,255,.1))}
.cbt-btn.danger{background:transparent;color:var(--dsw-alias-state-error-primary,#ef6b6b);border:1px solid rgba(239,107,107,.35)}
.cbt-btn.sm{padding:5px 9px;font-size:11.5px;border-radius:7px}
.cbt-section{margin-top:18px}
.cbt-secthead{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:8px}
.cbt-secttitle{font-size:12px;font-weight:700;letter-spacing:.01em}
.cbt-progress{height:8px;border-radius:99px;background:var(--dsw-alias-bg-layer-3,#202838);overflow:hidden}
.cbt-progress>i{display:block;height:100%;border-radius:99px;background:var(--cbt-grad-primary);transition:width .35s}
.cbt-cols{display:grid;grid-template-columns:1.15fr .85fr;gap:14px}
.cbt-list{display:flex;flex-direction:column;gap:8px}
.cbt-unit{display:flex;gap:10px;align-items:flex-start;padding:10px 11px;border:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.1));border-radius:10px;background:var(--dsw-alias-bg-layer-2,#151b26)}
.cbt-unit.current{border-color:var(--dsw-alias-border-selected,rgba(47,111,235,.55));background:var(--dsw-alias-interactive-bg-hover-accent,rgba(47,111,235,.1))}
.cbt-dot{width:9px;height:9px;border-radius:50%;margin-top:4px;flex:0 0 auto;background:var(--dsw-alias-label-tertiary,#8d99ab)}
.cbt-dot.study{background:var(--cbt-accent)}.cbt-dot.practice{background:var(--cbt-warn)}.cbt-dot.review{background:var(--cbt-accent-2)}.cbt-dot.assessment{background:var(--cbt-success)}.cbt-dot.done{background:var(--cbt-success)}
.cbt-unitname{font-size:13px;font-weight:600;line-height:1.35}
.cbt-unitmeta{font-size:11px;color:var(--dsw-alias-label-tertiary,#8d99ab);margin-top:3px;display:flex;gap:7px;flex-wrap:wrap}
.cbt-day{margin-bottom:12px}
.cbt-dayhead{display:flex;align-items:center;gap:8px;font-size:11.5px;font-weight:650;color:var(--dsw-alias-label-secondary,#b6c0cf);margin:0 0 6px 2px}
.cbt-dayhead span{font-weight:400;color:var(--dsw-alias-label-tertiary,#8d99ab)}
.cbt-mapwrap{overflow:auto;border:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.1));border-radius:12px;background:var(--dsw-alias-bg-layer-2,#151b26)}
.cbt-map{display:block;min-width:100%}
.cbt-path-layout{display:grid;grid-template-columns:minmax(0,1.25fr) minmax(300px,.75fr);gap:14px;align-items:start}
.cbt-path-listwrap{min-width:0}
.cbt-path-list{display:flex;flex-direction:column;gap:6px}
.cbt-path-row{display:flex;gap:10px;align-items:center;width:100%;text-align:left;background:var(--dsw-alias-bg-layer-2,#151b26);border:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.1));border-radius:10px;padding:9px 11px;cursor:pointer;color:inherit;font:inherit;transition:.14s}
.cbt-path-row:hover{background:var(--dsw-alias-card-fill-hover,#1b2432);border-color:var(--dsw-alias-border-l3,rgba(255,255,255,.25))}
.cbt-path-row.on{border-color:var(--dsw-alias-border-selected,rgba(47,111,235,.55));background:var(--dsw-alias-interactive-bg-hover-accent,rgba(47,111,235,.1))}
.cbt-path-marker{width:14px;display:flex;justify-content:center;flex:0 0 auto}
.cbt-path-dot{width:9px;height:9px;border-radius:50%;background:var(--dsw-alias-label-tertiary,#8d99ab)}
.cbt-path-dot.good{background:var(--cbt-success);box-shadow:0 0 0 3px color-mix(in srgb,var(--cbt-success) 15%,transparent)}
.cbt-path-dot.warn{background:var(--cbt-warn);box-shadow:0 0 0 3px color-mix(in srgb,var(--cbt-warn) 15%,transparent)}
.cbt-path-main{flex:1;min-width:0}
.cbt-path-top{display:flex;align-items:center;gap:8px;justify-content:space-between}
.cbt-path-title{font-size:13px;font-weight:650;line-height:1.35;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cbt-path-meta{font-size:11.5px;color:var(--dsw-alias-label-tertiary,#8d99ab);margin:3px 0 5px;display:flex;gap:8px;flex-wrap:wrap}
.cbt-path-arrow{color:var(--dsw-alias-label-tertiary,#8d99ab);font-size:20px;line-height:1;flex:0 0 auto}
.cbt-path-side{position:sticky;top:0;min-width:0}
.cbt-path-side .cbt-chapter{margin-top:0}
.cbt-path-empty{border:1px dashed var(--dsw-alias-border-l2,rgba(255,255,255,.18));border-radius:12px;padding:22px;color:var(--dsw-alias-label-tertiary,#8d99ab);font-size:12px;line-height:1.7;text-align:center}
.cbt-filter{border:1px solid var(--dsw-alias-border-l2,rgba(255,255,255,.16));background:transparent;color:var(--dsw-alias-label-secondary,#b6c0cf);border-radius:999px;padding:4px 9px;font:inherit;font-size:11.5px;cursor:pointer}
.cbt-filter.on{background:var(--dsw-alias-brand-primary,#5b8def);border-color:transparent;color:var(--dsw-alias-label-primary-inverted,#fff)}
.cbt-node{cursor:pointer}
.cbt-node rect{transition:.15s}
.cbt-node:hover rect{stroke:var(--dsw-alias-brand-primary,#5b8def);stroke-width:2}
.cbt-legend{display:flex;gap:14px;flex-wrap:wrap;font-size:11.5px;color:var(--dsw-alias-label-tertiary,#8d99ab);margin-top:8px}
.cbt-legend i{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:5px}
.cbt-chapter{border:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.1));border-radius:12px;padding:14px;background:var(--dsw-alias-card-fill,#161d29);margin-top:12px}
.cbt-chapter h3{margin:0 0 6px;font-size:15px}
.cbt-chapter p{margin:6px 0;font-size:13px;line-height:1.65;color:var(--dsw-alias-label-secondary,#b6c0cf)}
.cbt-tag{display:inline-block;font-size:10px;border:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.12));border-radius:6px;padding:2px 6px;margin:0 5px 5px 0;color:var(--dsw-alias-label-secondary,#b6c0cf);background:var(--dsw-alias-bg-layer-2,#151b26)}
.cbt-note-images{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px}
.cbt-note-thumb{position:relative;display:block;width:112px;height:84px;border-radius:8px;overflow:hidden;border:1px solid var(--dsw-alias-border-l2,rgba(255,255,255,.18));background:var(--dsw-alias-bg-layer-3,#202838)}
.cbt-note-thumb img{width:100%;height:100%;object-fit:cover;display:block}
.cbt-note-thumb button{position:absolute;top:3px;right:3px;width:20px;height:20px;border:0;border-radius:50%;background:rgba(0,0,0,.65);color:#fff;font-size:14px;line-height:18px;cursor:pointer;padding:0}
.cbt-note-thumb:hover{border-color:var(--dsw-alias-border-selected,rgba(47,111,235,.55))}
.cbt-heat{display:grid;grid-auto-flow:column;grid-template-rows:repeat(7,12px);gap:3px;overflow:auto;padding-bottom:4px}
.cbt-cell{width:12px;height:12px;border-radius:2px;background:var(--dsw-alias-bg-layer-3,#202838)}
.cbt-cell.l1{background:var(--cbt-heat-1)}.cbt-cell.l2{background:var(--cbt-heat-2)}.cbt-cell.l3{background:var(--cbt-heat-3)}.cbt-cell.l4{background:var(--cbt-heat-4)}
.cbt-bars{display:flex;flex-direction:column;gap:7px}
.cbt-bar{display:grid;grid-template-columns:minmax(120px,1.2fr) 1fr 42px;gap:8px;align-items:center;font-size:11.5px}
.cbt-bartrack{height:7px;border-radius:99px;background:var(--dsw-alias-bg-layer-3,#202838);overflow:hidden}
.cbt-bartrack>i{display:block;height:100%;border-radius:99px;background:var(--cbt-grad-success)}
.cbt-week{display:flex;align-items:flex-end;gap:7px;height:96px;padding-top:8px}
.cbt-weekcol{flex:1;display:flex;flex-direction:column;align-items:center;gap:5px;min-width:0}
.cbt-weekbar{width:100%;max-width:34px;border-radius:4px 4px 0 0;background:var(--cbt-grad-week);min-height:2px}
.cbt-weeklabel{font-size:10px;color:var(--dsw-alias-label-tertiary,#8d99ab);white-space:nowrap}
.cbt-ringrow{display:flex;gap:18px;align-items:center;flex-wrap:wrap}
.cbt-ring{position:relative;display:flex;align-items:center;justify-content:center}
.cbt-ringlabel{position:absolute;text-align:center;font-size:12px;font-weight:750}
.cbt-ringlabel small{display:block;font-size:9px;font-weight:400;color:var(--dsw-alias-label-tertiary,#8d99ab);margin-top:2px}
.cbt-input,.cbt-select,.cbt-textarea{width:100%;box-sizing:border-box;background:var(--dsw-alias-bg-layer-2,#151b26);border:1px solid var(--dsw-alias-border-l2,rgba(255,255,255,.16));color:var(--dsw-alias-label-primary,#e8edf7);border-radius:8px;padding:8px 9px;font:inherit;font-size:13px;outline:none}
.cbt-input:focus,.cbt-select:focus,.cbt-textarea:focus{border-color:var(--dsw-alias-border-selected,rgba(47,111,235,.6))}
.cbt-textarea{min-height:66px;resize:vertical}
.cbt-form{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.cbt-field label{display:block;font-size:10.5px;color:var(--dsw-alias-label-tertiary,#8d99ab);margin-bottom:4px}
.cbt-field.full{grid-column:1/-1}
.cbt-note{font-size:11px;color:var(--dsw-alias-label-tertiary,#8d99ab);line-height:1.6;background:var(--dsw-alias-bg-layer-2,#151b26);border:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.1));border-radius:9px;padding:9px 11px}
.cbt-toast{position:absolute;bottom:18px;left:50%;transform:translateX(-50%);background:var(--dsw-alias-toast-bg,#222b3a);color:var(--dsw-alias-toast-label,#fff);padding:8px 14px;border-radius:8px;font-size:11.5px;box-shadow:0 8px 30px rgba(0,0,0,.4);z-index:5;max-width:80%}
.cbt-err{background:rgba(239,107,107,.12);border:1px solid rgba(239,107,107,.35);color:var(--dsw-alias-state-error-primary,#ffb4b4);border-radius:9px;padding:9px 11px;font-size:11.5px;margin-bottom:10px;line-height:1.5}
.cbt-spin{width:13px;height:13px;border-radius:50%;border:2px solid rgba(255,255,255,.35);border-top-color:#fff;animation:cbtspin .8s linear infinite;display:inline-block}
@keyframes cbtspin{to{transform:rotate(360deg)}}
.cbt-divider{height:1px;background:var(--dsw-alias-border-l1,rgba(255,255,255,.1));margin:14px 0}
.cbt-weak{display:flex;flex-direction:column;gap:5px}
.cbt-weakrow{display:flex;justify-content:space-between;gap:8px;font-size:11.5px;color:var(--dsw-alias-label-secondary,#b6c0cf);padding:5px 0;border-bottom:1px dashed var(--dsw-alias-border-l1,rgba(255,255,255,.08))}
.cbt-weakrow:last-child{border-bottom:0}
.cbt-link{color:var(--dsw-alias-link,#6ea8ff);cursor:pointer;text-decoration:none;font-size:11px}
.cbt-mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.cbt-ovtop{display:flex;gap:16px;align-items:flex-start;flex-wrap:wrap}
.cbt-ovtop>.cbt-cover{width:76px;height:102px;font-size:28px}
.cbt-flex1{flex:1;min-width:230px}
.cbt-miniStack{display:flex;flex-direction:column;gap:4px}
.cbt-chiprow{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}
.cbt-theme-select{appearance:none;background:var(--dsw-alias-bg-layer-2,#151b26);border:1px solid var(--dsw-alias-border-l2,rgba(255,255,255,.18));color:var(--dsw-alias-label-secondary,#b6c0cf);border-radius:999px;padding:6px 26px 6px 10px;font:inherit;font-size:11px;outline:none;cursor:pointer;background-image:linear-gradient(45deg,transparent 50%,currentColor 50%),linear-gradient(135deg,currentColor 50%,transparent 50%);background-position:calc(100% - 13px) 50%,calc(100% - 9px) 50%;background-size:4px 4px,4px 4px;background-repeat:no-repeat}
.cbt-theme-select:hover{border-color:var(--dsw-alias-border-l3,rgba(255,255,255,.3))}
.cbt-backdrop[data-theme="reze"]{background:radial-gradient(ellipse at 12% 0%,rgba(139,63,184,.28),transparent 48%),radial-gradient(ellipse at 92% 100%,rgba(224,122,154,.12),transparent 44%),rgba(4,3,8,.92)}
.cbt-backdrop[data-theme="reze"] .cbt-modal{
 --dsw-alias-bg-layer-1:#0b0811;--dsw-alias-bg-layer-2:#130f1c;--dsw-alias-bg-layer-3:#20182c;
 --dsw-alias-card-fill:#110d19;--dsw-alias-card-fill-hover:#181223;
 --dsw-alias-border-l1:rgba(226,214,240,.12);--dsw-alias-border-l2:rgba(226,214,240,.2);--dsw-alias-border-l3:rgba(226,214,240,.3);--dsw-alias-border-selected:rgba(192,132,252,.55);
 --dsw-alias-label-primary:#f2ecf6;--dsw-alias-label-secondary:#c6b8d2;--dsw-alias-label-tertiary:#8b7d98;--dsw-alias-label-primary-inverted:#fff;
 --dsw-alias-brand-primary:#b06ad6;--dsw-alias-brand-text:#d8b4fe;--dsw-alias-link:#d8a8ff;
 --dsw-alias-button-primary-fill:#8b3fb8;--dsw-alias-button-primary-hover:#9d4fca;--dsw-alias-button-ghost-active-fill:rgba(226,214,240,.06);
 --dsw-alias-interactive-bg-hover:rgba(226,214,240,.07);--dsw-alias-interactive-bg-hover-accent:rgba(176,106,214,.14);
 --dsw-alias-state-success-primary:#a78bfa;--dsw-alias-state-warn-primary:#e07a9a;--dsw-alias-state-error-primary:#ef6b8b;
 --dsw-alias-state-success-secondary:rgba(167,139,250,.35);--dsw-alias-state-warn-secondary:rgba(224,122,154,.35);
 --dsw-alias-toast-bg:#1a1024;--dsw-alias-toast-label:#f5ecfa;
 --cbt-accent:#c084fc;--cbt-accent-2:#e07a9a;--cbt-success:#a78bfa;--cbt-warn:#e07a9a;--cbt-danger:#ef6b8b;
 --cbt-grad-primary:linear-gradient(90deg,#6d28d9,#c084fc);--cbt-grad-success:linear-gradient(90deg,#7c3aed,#c084fc);
 --cbt-grad-cover:linear-gradient(145deg,#2a0f3d,#8b3fb8);--cbt-grad-week:linear-gradient(180deg,#5b2b8a,#9d4fca);
 --cbt-glow:rgba(139,63,184,.3);--cbt-hero-bg:linear-gradient(135deg,rgba(139,63,184,.28),rgba(224,122,154,.14));
 --cbt-heat-1:rgba(192,132,252,.18);--cbt-heat-2:rgba(192,132,252,.38);--cbt-heat-3:rgba(192,132,252,.62);--cbt-heat-4:#c084fc;
 --cbt-node-mastered-bg:rgba(167,139,250,.14);--cbt-node-mastered-border:rgba(192,132,252,.58);
 --cbt-node-learning-bg:rgba(224,122,154,.14);--cbt-node-learning-border:rgba(224,122,154,.54);
 --cbt-node-idle:#130f1c;--cbt-node-edge:rgba(226,214,240,.26);
}
.cbt-backdrop[data-theme="eva01"]{background:radial-gradient(ellipse at 15% 0%,rgba(124,92,255,.28),transparent 48%),radial-gradient(ellipse at 88% 100%,rgba(157,255,91,.1),transparent 42%),rgba(5,4,9,.92)}
.cbt-backdrop[data-theme="eva01"] .cbt-modal{
 --dsw-alias-bg-layer-1:#0d0a14;--dsw-alias-bg-layer-2:#151020;--dsw-alias-bg-layer-3:#211a30;
 --dsw-alias-card-fill:#130f1d;--dsw-alias-card-fill-hover:#1a1427;
 --dsw-alias-border-l1:rgba(210,200,240,.12);--dsw-alias-border-l2:rgba(210,200,240,.2);--dsw-alias-border-l3:rgba(210,200,240,.3);--dsw-alias-border-selected:rgba(157,255,91,.48);
 --dsw-alias-label-primary:#ece7f7;--dsw-alias-label-secondary:#b9aecb;--dsw-alias-label-tertiary:#7f7394;--dsw-alias-label-primary-inverted:#fff;
 --dsw-alias-brand-primary:#a78bfa;--dsw-alias-brand-text:#c4b5fd;--dsw-alias-link:#b8a1ff;
 --dsw-alias-button-primary-fill:#7c5cff;--dsw-alias-button-primary-hover:#8d70ff;--dsw-alias-button-ghost-active-fill:rgba(167,139,250,.09);
 --dsw-alias-interactive-bg-hover:rgba(167,139,250,.09);--dsw-alias-interactive-bg-hover-accent:rgba(157,255,91,.08);
 --dsw-alias-state-success-primary:#9dff5b;--dsw-alias-state-warn-primary:#e6b566;--dsw-alias-state-error-primary:#ef6b8b;
 --dsw-alias-state-success-secondary:rgba(157,255,91,.3);--dsw-alias-state-warn-secondary:rgba(230,181,102,.35);
 --dsw-alias-toast-bg:#1b1330;--dsw-alias-toast-label:#f2edff;
 --cbt-accent:#a78bfa;--cbt-accent-2:#9dff5b;--cbt-success:#9dff5b;--cbt-warn:#e6b566;--cbt-danger:#ef6b8b;
 --cbt-grad-primary:linear-gradient(90deg,#7c5cff,#a78bfa);--cbt-grad-success:linear-gradient(90deg,#5fbf4a,#9dff5b);
 --cbt-grad-cover:linear-gradient(145deg,#2b1650,#7c5cff);--cbt-grad-week:linear-gradient(180deg,#5b3fb0,#8b6cf0);
 --cbt-glow:rgba(124,92,255,.32);--cbt-hero-bg:linear-gradient(135deg,rgba(124,92,255,.3),rgba(157,255,91,.14));
 --cbt-heat-1:rgba(157,255,91,.16);--cbt-heat-2:rgba(157,255,91,.32);--cbt-heat-3:rgba(157,255,91,.56);--cbt-heat-4:#9dff5b;
 --cbt-node-mastered-bg:rgba(157,255,91,.12);--cbt-node-mastered-border:rgba(157,255,91,.52);
 --cbt-node-learning-bg:rgba(167,139,250,.16);--cbt-node-learning-border:rgba(167,139,250,.6);
 --cbt-node-idle:#151020;--cbt-node-edge:rgba(210,200,240,.25);
}
.cbt-backdrop[data-theme="rei"]{background:radial-gradient(ellipse at 14% 0%,rgba(143,211,255,.2),transparent 48%),radial-gradient(ellipse at 90% 100%,rgba(217,138,154,.08),transparent 44%),rgba(4,8,12,.93)}
.cbt-backdrop[data-theme="rei"] .cbt-modal{
 --dsw-alias-bg-layer-1:#0b1016;--dsw-alias-bg-layer-2:#121a23;--dsw-alias-bg-layer-3:#1c2834;
 --dsw-alias-card-fill:#0f161e;--dsw-alias-card-fill-hover:#16212c;
 --dsw-alias-border-l1:rgba(208,228,242,.12);--dsw-alias-border-l2:rgba(208,228,242,.2);--dsw-alias-border-l3:rgba(208,228,242,.3);--dsw-alias-border-selected:rgba(143,211,255,.5);
 --dsw-alias-label-primary:#eef6fa;--dsw-alias-label-secondary:#b9c9d6;--dsw-alias-label-tertiary:#7e92a0;--dsw-alias-label-primary-inverted:#fff;
 --dsw-alias-brand-primary:#8fd3ff;--dsw-alias-brand-text:#c9eaff;--dsw-alias-link:#9bdcff;
 --dsw-alias-button-primary-fill:#356f8f;--dsw-alias-button-primary-hover:#3f82a6;--dsw-alias-button-ghost-active-fill:rgba(208,228,242,.06);
 --dsw-alias-interactive-bg-hover:rgba(208,228,242,.07);--dsw-alias-interactive-bg-hover-accent:rgba(143,211,255,.13);
 --dsw-alias-state-success-primary:#8fd3c7;--dsw-alias-state-warn-primary:#d99a9a;--dsw-alias-state-error-primary:#e87989;
 --dsw-alias-state-success-secondary:rgba(143,211,199,.3);--dsw-alias-state-warn-secondary:rgba(217,154,154,.32);
 --dsw-alias-toast-bg:#101c26;--dsw-alias-toast-label:#eef6fa;
 --cbt-accent:#8fd3ff;--cbt-accent-2:#d98a9a;--cbt-success:#8fd3c7;--cbt-warn:#d99a9a;--cbt-danger:#e87989;
 --cbt-grad-primary:linear-gradient(90deg,#3d7fa3,#8fd3ff);--cbt-grad-success:linear-gradient(90deg,#4f9f94,#9fe0d4);
 --cbt-grad-cover:linear-gradient(145deg,#1c3f57,#4d8fb3);--cbt-grad-week:linear-gradient(180deg,#3a6f8f,#7fb8d8);
 --cbt-glow:rgba(143,211,255,.28);--cbt-hero-bg:linear-gradient(135deg,rgba(143,211,255,.24),rgba(217,138,154,.1));
 --cbt-heat-1:rgba(143,211,255,.16);--cbt-heat-2:rgba(143,211,255,.32);--cbt-heat-3:rgba(143,211,255,.56);--cbt-heat-4:#8fd3ff;
 --cbt-node-mastered-bg:rgba(143,211,255,.13);--cbt-node-mastered-border:rgba(143,211,255,.52);
 --cbt-node-learning-bg:rgba(217,138,154,.13);--cbt-node-learning-border:rgba(217,138,154,.5);
 --cbt-node-idle:#121a23;--cbt-node-edge:rgba(208,228,242,.24);
}
.cbt-backdrop[data-theme="saber"]{background:radial-gradient(ellipse at 12% 0%,rgba(212,175,55,.16),transparent 46%),radial-gradient(ellipse at 92% 100%,rgba(127,166,201,.12),transparent 44%),rgba(4,6,10,.93)}
.cbt-backdrop[data-theme="saber"] .cbt-modal{
 --dsw-alias-bg-layer-1:#0a0e15;--dsw-alias-bg-layer-2:#111826;--dsw-alias-bg-layer-3:#1b2536;
 --dsw-alias-card-fill:#0e1520;--dsw-alias-card-fill-hover:#151e2c;
 --dsw-alias-border-l1:rgba(212,190,140,.14);--dsw-alias-border-l2:rgba(212,190,140,.22);--dsw-alias-border-l3:rgba(212,190,140,.32);--dsw-alias-border-selected:rgba(212,175,55,.5);
 --dsw-alias-label-primary:#f3ecdc;--dsw-alias-label-secondary:#c9c0ac;--dsw-alias-label-tertiary:#8a806d;--dsw-alias-label-primary-inverted:#fff;
 --dsw-alias-brand-primary:#d4af37;--dsw-alias-brand-text:#e6cf82;--dsw-alias-link:#e0c46b;
 --dsw-alias-button-primary-fill:#8a6d2a;--dsw-alias-button-primary-hover:#a58433;--dsw-alias-button-ghost-active-fill:rgba(212,190,140,.06);
 --dsw-alias-interactive-bg-hover:rgba(212,190,140,.07);--dsw-alias-interactive-bg-hover-accent:rgba(212,175,55,.12);
 --dsw-alias-state-success-primary:#a9c9a0;--dsw-alias-state-warn-primary:#d4af37;--dsw-alias-state-error-primary:#d17a7a;
 --dsw-alias-state-success-secondary:rgba(169,201,160,.3);--dsw-alias-state-warn-secondary:rgba(212,175,55,.28);
 --dsw-alias-toast-bg:#1a160c;--dsw-alias-toast-label:#f7efd8;
 --cbt-accent:#e2c46b;--cbt-accent-2:#7fa6c9;--cbt-success:#a9c9a0;--cbt-warn:#d4af37;--cbt-danger:#d17a7a;
 --cbt-grad-primary:linear-gradient(90deg,#6d5420,#d4af37);--cbt-grad-success:linear-gradient(90deg,#5f7f55,#a9c9a0);
 --cbt-grad-cover:linear-gradient(145deg,#2a2414,#b08a36);--cbt-grad-week:linear-gradient(180deg,#6d5420,#c9a84a);
 --cbt-glow:rgba(212,175,55,.28);--cbt-hero-bg:linear-gradient(135deg,rgba(212,175,55,.22),rgba(127,166,201,.12));
 --cbt-heat-1:rgba(212,175,55,.15);--cbt-heat-2:rgba(212,175,55,.3);--cbt-heat-3:rgba(212,175,55,.52);--cbt-heat-4:#d4af37;
 --cbt-node-mastered-bg:rgba(169,201,160,.13);--cbt-node-mastered-border:rgba(169,201,160,.5);
 --cbt-node-learning-bg:rgba(212,175,55,.12);--cbt-node-learning-border:rgba(212,175,55,.5);
 --cbt-node-idle:#111826;--cbt-node-edge:rgba(212,190,140,.24);
}
.cbt-backdrop[data-theme="spirited"]{background:radial-gradient(ellipse at 12% 0%,rgba(224,163,75,.18),transparent 46%),radial-gradient(ellipse at 92% 100%,rgba(111,163,154,.12),transparent 44%),rgba(4,9,9,.92)}
.cbt-backdrop[data-theme="spirited"] .cbt-modal{
 --dsw-alias-bg-layer-1:#0b1312;--dsw-alias-bg-layer-2:#13201e;--dsw-alias-bg-layer-3:#1e302c;
 --dsw-alias-card-fill:#101a18;--dsw-alias-card-fill-hover:#172622;
 --dsw-alias-border-l1:rgba(224,206,176,.12);--dsw-alias-border-l2:rgba(224,206,176,.2);--dsw-alias-border-l3:rgba(224,206,176,.3);--dsw-alias-border-selected:rgba(224,163,75,.5);
 --dsw-alias-label-primary:#f4eee2;--dsw-alias-label-secondary:#cbbfae;--dsw-alias-label-tertiary:#8e8272;--dsw-alias-label-primary-inverted:#fff;
 --dsw-alias-brand-primary:#e0a34b;--dsw-alias-brand-text:#f0c987;--dsw-alias-link:#e8b86a;
 --dsw-alias-button-primary-fill:#b85c38;--dsw-alias-button-primary-hover:#cc6d46;--dsw-alias-button-ghost-active-fill:rgba(224,206,176,.06);
 --dsw-alias-interactive-bg-hover:rgba(224,206,176,.07);--dsw-alias-interactive-bg-hover-accent:rgba(224,163,75,.12);
 --dsw-alias-state-success-primary:#86b8a3;--dsw-alias-state-warn-primary:#e0a34b;--dsw-alias-state-error-primary:#d97878;
 --dsw-alias-state-success-secondary:rgba(134,184,163,.3);--dsw-alias-state-warn-secondary:rgba(224,163,75,.28);
 --dsw-alias-toast-bg:#1a120c;--dsw-alias-toast-label:#f7ebd9;
 --cbt-accent:#e0a34b;--cbt-accent-2:#6fa39a;--cbt-success:#86b8a3;--cbt-warn:#e0a34b;--cbt-danger:#d97878;
 --cbt-grad-primary:linear-gradient(90deg,#8a4a2c,#e0a34b);--cbt-grad-success:linear-gradient(90deg,#4f7f6f,#9cc9b6);
 --cbt-grad-cover:linear-gradient(145deg,#243b36,#b85c38);--cbt-grad-week:linear-gradient(180deg,#6d3f2a,#d08a48);
 --cbt-glow:rgba(224,163,75,.25);--cbt-hero-bg:linear-gradient(135deg,rgba(224,163,75,.2),rgba(111,163,154,.14));
 --cbt-heat-1:rgba(224,163,75,.14);--cbt-heat-2:rgba(224,163,75,.28);--cbt-heat-3:rgba(224,163,75,.5);--cbt-heat-4:#e0a34b;
 --cbt-node-mastered-bg:rgba(134,184,163,.13);--cbt-node-mastered-border:rgba(134,184,163,.5);
 --cbt-node-learning-bg:rgba(224,163,75,.12);--cbt-node-learning-border:rgba(224,163,75,.5);
 --cbt-node-idle:#13201e;--cbt-node-edge:rgba(224,206,176,.24);
}
.cbt-backdrop[data-theme="ghost"]{background:radial-gradient(ellipse at 14% 0%,rgba(79,209,217,.18),transparent 48%),radial-gradient(ellipse at 90% 100%,rgba(224,163,75,.08),transparent 42%),rgba(3,7,9,.94)}
.cbt-backdrop[data-theme="ghost"] .cbt-modal{
 --dsw-alias-bg-layer-1:#090e11;--dsw-alias-bg-layer-2:#10181c;--dsw-alias-bg-layer-3:#19262b;
 --dsw-alias-card-fill:#0d1519;--dsw-alias-card-fill-hover:#142127;
 --dsw-alias-border-l1:rgba(190,220,225,.12);--dsw-alias-border-l2:rgba(190,220,225,.2);--dsw-alias-border-l3:rgba(190,220,225,.3);--dsw-alias-border-selected:rgba(79,209,217,.5);
 --dsw-alias-label-primary:#e7f3f5;--dsw-alias-label-secondary:#a8c1c7;--dsw-alias-label-tertiary:#6e858c;--dsw-alias-label-primary-inverted:#fff;
 --dsw-alias-brand-primary:#4fd1d9;--dsw-alias-brand-text:#9be9ee;--dsw-alias-link:#7fe3e8;
 --dsw-alias-button-primary-fill:#1f6f78;--dsw-alias-button-primary-hover:#26848f;--dsw-alias-button-ghost-active-fill:rgba(190,220,225,.06);
 --dsw-alias-interactive-bg-hover:rgba(190,220,225,.07);--dsw-alias-interactive-bg-hover-accent:rgba(79,209,217,.12);
 --dsw-alias-state-success-primary:#6fd6c3;--dsw-alias-state-warn-primary:#e0a34b;--dsw-alias-state-error-primary:#e06b7a;
 --dsw-alias-state-success-secondary:rgba(111,214,195,.3);--dsw-alias-state-warn-secondary:rgba(224,163,75,.28);
 --dsw-alias-toast-bg:#0c1a1e;--dsw-alias-toast-label:#e7f3f5;
 --cbt-accent:#4fd1d9;--cbt-accent-2:#e0a34b;--cbt-success:#6fd6c3;--cbt-warn:#e0a34b;--cbt-danger:#e06b7a;
 --cbt-grad-primary:linear-gradient(90deg,#1f6f78,#4fd1d9);--cbt-grad-success:linear-gradient(90deg,#2f8f7f,#7fe0ca);
 --cbt-grad-cover:linear-gradient(145deg,#0d2a30,#1f6f78);--cbt-grad-week:linear-gradient(180deg,#164f56,#3fa7b0);
 --cbt-glow:rgba(79,209,217,.24);--cbt-hero-bg:linear-gradient(135deg,rgba(79,209,217,.2),rgba(224,163,75,.1));
 --cbt-heat-1:rgba(79,209,217,.14);--cbt-heat-2:rgba(79,209,217,.28);--cbt-heat-3:rgba(79,209,217,.5);--cbt-heat-4:#4fd1d9;
 --cbt-node-mastered-bg:rgba(111,214,195,.12);--cbt-node-mastered-border:rgba(111,214,195,.5);
 --cbt-node-learning-bg:rgba(224,163,75,.12);--cbt-node-learning-border:rgba(224,163,75,.5);
 --cbt-node-idle:#10181c;--cbt-node-edge:rgba(190,220,225,.24);
}
.cbt-backdrop[data-theme="frieren"]{background:radial-gradient(ellipse at 12% 0%,rgba(159,196,143,.16),transparent 48%),radial-gradient(ellipse at 90% 100%,rgba(217,184,108,.1),transparent 42%),rgba(4,8,6,.92)}
.cbt-backdrop[data-theme="frieren"] .cbt-modal{
 --dsw-alias-bg-layer-1:#0b110e;--dsw-alias-bg-layer-2:#121b16;--dsw-alias-bg-layer-3:#1c2a22;
 --dsw-alias-card-fill:#0f1713;--dsw-alias-card-fill-hover:#16241c;
 --dsw-alias-border-l1:rgba(214,228,204,.12);--dsw-alias-border-l2:rgba(214,228,204,.2);--dsw-alias-border-l3:rgba(214,228,204,.3);--dsw-alias-border-selected:rgba(159,196,143,.5);
 --dsw-alias-label-primary:#eff4e8;--dsw-alias-label-secondary:#c2cdb8;--dsw-alias-label-tertiary:#7f8d78;--dsw-alias-label-primary-inverted:#fff;
 --dsw-alias-brand-primary:#9fc48f;--dsw-alias-brand-text:#c9e2bb;--dsw-alias-link:#b7d6a1;
 --dsw-alias-button-primary-fill:#3f6b4a;--dsw-alias-button-primary-hover:#4c7f59;--dsw-alias-button-ghost-active-fill:rgba(214,228,204,.06);
 --dsw-alias-interactive-bg-hover:rgba(214,228,204,.07);--dsw-alias-interactive-bg-hover-accent:rgba(159,196,143,.12);
 --dsw-alias-state-success-primary:#9fc48f;--dsw-alias-state-warn-primary:#d9b86c;--dsw-alias-state-error-primary:#d97a7a;
 --dsw-alias-state-success-secondary:rgba(159,196,143,.3);--dsw-alias-state-warn-secondary:rgba(217,184,108,.28);
 --dsw-alias-toast-bg:#121a12;--dsw-alias-toast-label:#eff4e8;
 --cbt-accent:#b7d6a1;--cbt-accent-2:#d9b86c;--cbt-success:#9fc48f;--cbt-warn:#d9b86c;--cbt-danger:#d97a7a;
 --cbt-grad-primary:linear-gradient(90deg,#3f6b4a,#9fc48f);--cbt-grad-success:linear-gradient(90deg,#4f7f55,#b7d6a1);
 --cbt-grad-cover:linear-gradient(145deg,#1d3326,#4f7a5a);--cbt-grad-week:linear-gradient(180deg,#2f5638,#6f9f72);
 --cbt-glow:rgba(159,196,143,.24);--cbt-hero-bg:linear-gradient(135deg,rgba(159,196,143,.2),rgba(217,184,108,.12));
 --cbt-heat-1:rgba(159,196,143,.14);--cbt-heat-2:rgba(159,196,143,.28);--cbt-heat-3:rgba(159,196,143,.5);--cbt-heat-4:#9fc48f;
 --cbt-node-mastered-bg:rgba(159,196,143,.12);--cbt-node-mastered-border:rgba(159,196,143,.5);
 --cbt-node-learning-bg:rgba(217,184,108,.12);--cbt-node-learning-border:rgba(217,184,108,.5);
 --cbt-node-idle:#121b16;--cbt-node-edge:rgba(214,228,204,.24);
}
.cbt-backdrop[data-theme="eyecare"]{background:rgba(38,35,27,.55)}
.cbt-backdrop[data-theme="eyecare"] .cbt-modal{
 color-scheme:light;
 --dsw-alias-bg-layer-1:#ece5d5;--dsw-alias-bg-layer-2:#f3eee2;--dsw-alias-bg-layer-3:#ddd4c1;
 --dsw-alias-card-fill:#f7f2e7;--dsw-alias-card-fill-hover:#fbf8ef;
 --dsw-alias-border-l1:rgba(90,82,62,.18);--dsw-alias-border-l2:rgba(90,82,62,.26);--dsw-alias-border-l3:rgba(90,82,62,.36);--dsw-alias-border-selected:rgba(95,127,88,.5);
 --dsw-alias-label-primary:#3f3b31;--dsw-alias-label-secondary:#6d6657;--dsw-alias-label-tertiary:#958c79;--dsw-alias-label-primary-inverted:#fff;
 --dsw-alias-brand-primary:#5f7f58;--dsw-alias-brand-text:#4f6f49;--dsw-alias-link:#4f7f6a;
 --dsw-alias-button-primary-fill:#5f7f58;--dsw-alias-button-primary-hover:#6f8f68;--dsw-alias-button-ghost-active-fill:rgba(90,82,62,.08);
 --dsw-alias-interactive-bg-hover:rgba(90,82,62,.07);--dsw-alias-interactive-bg-hover-accent:rgba(95,127,88,.12);
 --dsw-alias-state-success-primary:#4f7f62;--dsw-alias-state-warn-primary:#a8792f;--dsw-alias-state-error-primary:#a85454;
 --dsw-alias-state-success-secondary:rgba(79,127,98,.3);--dsw-alias-state-warn-secondary:rgba(168,121,47,.28);
 --dsw-alias-toast-bg:#3f3b31;--dsw-alias-toast-label:#f7f2e7;
 --cbt-accent:#6f8f68;--cbt-accent-2:#b08a3c;--cbt-success:#5f8f6a;--cbt-warn:#b5893c;--cbt-danger:#b15a5a;
 --cbt-grad-primary:linear-gradient(90deg,#5f7f58,#8aab78);--cbt-grad-success:linear-gradient(90deg,#4f7f62,#8fbf8a);
 --cbt-grad-cover:linear-gradient(145deg,#6f7f5a,#a8a06a);--cbt-grad-week:linear-gradient(180deg,#7a8a5a,#a8a06a);
 --cbt-glow:rgba(95,127,88,.18);--cbt-hero-bg:linear-gradient(135deg,rgba(95,127,88,.14),rgba(176,138,60,.1));
 --cbt-heat-1:rgba(95,127,88,.12);--cbt-heat-2:rgba(95,127,88,.22);--cbt-heat-3:rgba(95,127,88,.36);--cbt-heat-4:#6f8f68;
 --cbt-node-mastered-bg:rgba(95,143,106,.1);--cbt-node-mastered-border:rgba(95,143,106,.45);
 --cbt-node-learning-bg:rgba(176,138,60,.1);--cbt-node-learning-border:rgba(176,138,60,.4);
 --cbt-node-idle:#f3eee2;--cbt-node-edge:rgba(90,82,62,.22);
}
.cbt-backdrop[data-theme="eyecare"] .cbt-pill{border-color:rgba(90,82,62,.18);background:rgba(255,255,255,.35)}
.cbt-backdrop[data-theme="eyecare"] .cbt-spin{border-color:rgba(63,59,49,.25);border-top-color:#5f7f58}
.cbt-backdrop[data-theme="eyecare"] .cbt-toast{box-shadow:0 8px 24px rgba(63,59,49,.18)}
@media (max-width:900px){
 .cbt-head{padding-right:72px}
 .cbt-modal{height:96vh;width:98vw;border-radius:12px}
 .cbt-body{flex-direction:column}
 .cbt-side{width:auto;max-height:150px;border-right:0;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.1));display:flex;gap:8px;overflow-x:auto;padding:8px}
 .cbt-sidehead{display:none}
 .cbt-bookcard{min-width:180px;margin:0}
 .cbt-grid{grid-template-columns:repeat(2,minmax(0,1fr))}
 .cbt-cols{grid-template-columns:1fr}
 .cbt-form{grid-template-columns:1fr}
 .cbt-scroll{padding:12px}
 .cbt-drop{min-width:0;width:100%}
 .cbt-path-layout{grid-template-columns:1fr}
 .cbt-path-side{position:static}

}
`

    const ICONS = {
      book: 'M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21.5v-16Zm3 1.5v10.2c.8-.2 1.6-.2 2.5 0V7H7Zm4.5 0v10.4c.8-.1 1.7-.1 2.5 0V7h-2.5Zm4 0v10.2c.8-.2 1.6-.2 2.5 0V7h-2.5Z',
      plus: 'M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6V5Z',
      close: 'M6.4 5 12 10.6 17.6 5 19 6.4 13.4 12 19 17.6 17.6 19 12 13.4 6.4 19 5 17.6 10.6 12 5 6.4 6.4 5Z',
      play: 'M8 5.2v13.6L19 12 8 5.2Z',
      check: 'M9.2 16.2 4.9 11.9l-1.4 1.4 5.7 5.7L20 8.2l-1.4-1.4-9.4 9.4Z',
      map: 'M9 4 3 6.5v13L9 17l6 2.5 6-2.5v-13L15 6.5 9 4Zm0 2.2 4.5 1.9v9.4L9 15.6V6.2Z',
      chart: 'M4 20h16v-1.8H5.8V4H4v16Zm4.2-3.2h2.2v-6H8.2v6Zm3.8 0h2.2V6.8H12v10Zm3.8 0h2.2V9.5h-2.2v7.3Z',
      calendar: 'M7 3v2H4v15h16V5h-3V3h-2v2H9V3H7Zm11 6v9H6V9h12Z',
      refresh: 'M12 4a8 8 0 1 1-7.5 5.2l1.9.7A6 6 0 1 0 8 7.3V10H6V4h6v2h-3.2A8 8 0 0 1 12 4Z',
      trash: 'M8 3h8l1 2h4v2H3V5h4l1-2Zm-2 6h12l-1 12H7L6 9Zm3 2v8h2v-8H9Zm4 0v8h2v-8h-2Z',
      spark: 'M12 2l1.8 6.2L20 10l-6.2 1.8L12 18l-1.8-6.2L4 10l6.2-1.8L12 2Z',
      pause: 'M7 5h3v14H7V5Zm7 0h3v14h-3V5Z',
      search: 'M10.5 4a6.5 6.5 0 1 0 4 11.6l4.2 4.2 1.4-1.4-4.2-4.2A6.5 6.5 0 0 0 10.5 4Zm0 2a4.5 4.5 0 1 1 0 9 4.5 4.5 0 0 1 0-9Z',
    }

    function Icon({ name, size = 16, style }) {
      return h('svg', {
        viewBox: '0 0 24 24', width: size, height: size, 'aria-hidden': true, style,
        fill: 'currentColor',
      }, h('path', { d: ICONS[name] || ICONS.book }))
    }

    const FRIENDLY_ERRORS = {
      analysis_incomplete: '全书还没分析完。先让 AI 把剩余章节读完并保存分析。',
      book_analysis_required: '还差全书综合结论。先让 AI 生成全书分析报告，再制定计划。',
      chapter_not_fully_read: '这一章还有原文块没读完。让 AI 继续 read 到 chapterReady 再保存。',
      path_required: '请选择要导入的书籍文件。',
      file_not_found: '找不到这个文件，请检查路径后重试。',
      unsupported_format: '只支持 PDF、EPUB、Markdown、TXT。',
      profile_required: '先填写学习背景和目标，才能生成计划。',
      plan_not_found: '还没有学习计划。先让 AI 根据全书分析生成计划。',
      plan_pending_confirmation: '计划还在等待你确认，确认后才会开始阅读。',
      plan_not_active: '当前计划状态不允许这个操作。',
      invalid_profile: '学习背景里的数值不合法，请检查每日时间和期限。',
      book_not_found: '找不到这本书，可能已被删除。',
      point_results_required: '这次评估需要至少 2 个知识点的逐点结果（pointResults），不能只给整章分数。',
      backend_timeout: '本地解析超时了。文件可能过大或格式复杂，请稍后重试。',
    }

    async function api(path, options) {
      const headers = new Headers(options?.headers || {})
      const token = apiToken()
      if (!token) throw new Error('插件 API 未授权：请刷新页面或重启 DSH 后再试')
      headers.set('X-CS-Book-Tutor-Token', token)
      const response = await fetch(API + path, { ...(options || {}), headers })
      let payload
      try {
        payload = await response.json()
      } catch {
        throw new Error('本地服务返回了无法解析的响应')
      }
      if (!payload.ok) {
        const error = new Error(FRIENDLY_ERRORS[payload.error?.code] || payload.error?.message || '操作失败')
        error.code = payload.error?.code
        error.details = payload.error?.details
        throw error
      }
      return payload.data
    }

    function compressImageFile(file) {
      return new Promise((resolve, reject) => {
        if (!file || !file.type || !file.type.startsWith('image/')) {
          reject(new Error('不是图片文件'))
          return
        }
        const url = URL.createObjectURL(file)
        const image = new Image()
        image.onload = () => {
          try {
            const max = 1800
            const scale = Math.min(1, max / Math.max(image.width, image.height))
            const canvas = document.createElement('canvas')
            canvas.width = Math.max(1, Math.round(image.width * scale))
            canvas.height = Math.max(1, Math.round(image.height * scale))
            const ctx = canvas.getContext('2d')
            ctx.fillStyle = '#ffffff'
            ctx.fillRect(0, 0, canvas.width, canvas.height)
            ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
            resolve(canvas.toDataURL('image/jpeg', 0.86))
          } catch (error) {
            reject(error)
          } finally {
            URL.revokeObjectURL(url)
          }
        }
        image.onerror = () => {
          URL.revokeObjectURL(url)
          reject(new Error('图片无法读取'))
        }
        image.src = url
      })
    }

    function fmtMin(minutes) {
      const value = Math.max(0, Number(minutes) || 0)
      if (value < 60) return `${value} 分钟`
      const hours = Math.floor(value / 60)
      const mins = Math.round(value % 60)
      return mins ? `${hours} 小时 ${mins} 分` : `${hours} 小时`
    }

    function fmtDate(iso) {
      if (!iso) return '—'
      const d = new Date(iso.length <= 10 ? `${iso}T00:00:00` : iso)
      if (Number.isNaN(d.getTime())) return iso
      return `${d.getMonth() + 1}/${d.getDate()}`
    }

    function fmtFullDate(iso) {
      if (!iso) return '—'
      const d = new Date(iso.length <= 10 ? `${iso}T00:00:00` : iso)
      if (Number.isNaN(d.getTime())) return iso
      return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`
    }

    function todayIso() {
      const d = new Date()
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    }

    function kindLabel(kind) {
      return { study: '学习', practice: '编程实践', review: '复习', assessment: '测试' }[kind] || kind
    }

    function planStatusLabel(status) {
      return { draft: '待确认', active: '进行中', paused: '已暂停', archived: '已归档', complete: '已完成' }[status] || status || ''
    }

    function presetLabel(kind) {
      return { study: '每日学习', review: '错题复习', test: '阶段测试', weekly_report: '每周报告', task: '学习任务' }[kind] || kind
    }

    function statusText(chapter) {
      if (chapter.studyStatus === 'completed' && chapter.mastery >= 80) return '已掌握'
      if (chapter.studyStatus === 'completed') return '已完成'
      if (chapter.studyStatus === 'in_progress' || chapter.mastery > 0) return '学习中'
      if (chapter.status === 'analyzed') return '待学习'
      return '待分析'
    }

    function statusTone(chapter) {
      if (chapter.studyStatus === 'completed' && chapter.mastery >= 80) return 'good'
      if (chapter.studyStatus === 'completed') return 'warn'
      if (chapter.studyStatus === 'in_progress' || chapter.mastery > 0) return 'warn'
      return ''
    }

    function Button({ children, variant = '', size = '', icon, onClick, disabled, title, type = 'button' }) {
      const cls = `cbt-btn ${variant} ${size}`.trim()
      return h('button', { type, className: cls, onClick, disabled, title },
        icon ? h(Icon, { name: icon, size: size === 'sm' ? 12 : 14 }) : null,
        children)
    }

    function Pill({ children, tone = '' }) {
      return h('span', { className: `cbt-pill ${tone}`.trim() }, children)
    }

    function Stat({ label, value, suffix, sub }) {
      return h('div', { className: 'cbt-card' },
        h('div', { className: 'cbt-k' }, label),
        h('div', { className: 'cbt-v' }, value, suffix ? h('small', null, suffix) : null),
        sub ? h('div', { className: 'cbt-subtle', style: { marginTop: 5 } }, sub) : null)
    }

    function Ring({ value, label, size = 92, stroke = 8, color = 'var(--cbt-accent,#5b8def)' }) {
      const pct = Math.max(0, Math.min(100, Number(value) || 0))
      const r = (size - stroke) / 2
      const c = 2 * Math.PI * r
      return h('div', { className: 'cbt-ring', style: { width: size, height: size } },
        h('svg', { width: size, height: size, viewBox: `0 0 ${size} ${size}`, 'aria-hidden': true },
          h('circle', { cx: size / 2, cy: size / 2, r, fill: 'none', stroke: 'var(--dsw-alias-bg-layer-3,#202838)', strokeWidth: stroke }),
          h('circle', {
            cx: size / 2, cy: size / 2, r, fill: 'none', stroke: color, strokeWidth: stroke,
            strokeLinecap: 'round', strokeDasharray: `${(pct / 100) * c} ${c}`,
            transform: `rotate(-90 ${size / 2} ${size / 2})`,
          })),
        h('div', { className: 'cbt-ringlabel' }, `${Math.round(pct)}%`, h('small', null, label)))
    }

    function Heatmap({ days }) {
      const values = days || []
      const max = Math.max(1, ...values.map((d) => d.minutes || 0))
      return h('div', null,
        h('div', { className: 'cbt-heat' },
          values.map((d) => {
            const ratio = (d.minutes || 0) / max
            const level = d.minutes === 0 ? 0 : ratio < 0.25 ? 1 : ratio < 0.5 ? 2 : ratio < 0.75 ? 3 : 4
            return h('div', {
              key: d.date, className: `cbt-cell ${level ? `l${level}` : ''}`.trim(),
              title: `${d.date} · ${d.minutes} 分钟 · ${d.tasks} 项任务`,
            })
          })),
        h('div', { className: 'cbt-legend', style: { marginTop: 8 } },
          h('span', null, '少'), [0, 1, 2, 3, 4].map((l) => h('i', {
            key: l, style: { background: l === 0 ? 'var(--dsw-alias-bg-layer-3,#202838)' : l === 1 ? 'var(--cbt-heat-1)' : l === 2 ? 'var(--cbt-heat-2)' : l === 3 ? 'var(--cbt-heat-3)' : 'var(--cbt-heat-4)' },
          })), h('span', null, '多')))
    }

    function BarChart({ chapters }) {
      const list = (chapters || []).filter((c) => c.status === 'analyzed')
      if (!list.length) return h('div', { className: 'cbt-subtle' }, '完成章节分析后显示掌握度。')
      return h('div', { className: 'cbt-bars' },
        list.map((c) => h('div', { className: 'cbt-bar', key: c.id },
          h('div', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, title: c.title },
            `${c.ordinal}. ${c.title}`),
          h('div', { className: 'cbt-bartrack' }, h('i', { style: { width: `${c.mastery}%` } })),
          h('div', { style: { textAlign: 'right', color: 'var(--dsw-alias-label-tertiary,#8d99ab)' } }, `${Math.round(c.mastery)}%`))))
    }

    function WeeklyTrend({ items }) {
      const list = items || []
      const max = Math.max(1, ...list.map((i) => i.minutes || 0))
      return h('div', { className: 'cbt-week' },
        list.map((item) => h('div', { className: 'cbt-weekcol', key: item.start, title: `${item.start} ~ ${item.end}: ${item.minutes} 分钟` },
          h('div', { style: { flex: 1, display: 'flex', alignItems: 'flex-end', width: '100%' } },
            h('div', { className: 'cbt-weekbar', style: { height: `${Math.max(2, (item.minutes / max) * 80)}px` } })),
          h('div', { className: 'cbt-weeklabel' }, item.label))))
    }

    function SkillMap({ chapters, onSelect, selectedId }) {
      const list = chapters || []
      if (!list.length) return h('div', { className: 'cbt-subtle' }, '导入并分析书籍后显示学习地图。')
      const byId = new Map(list.map((c) => [c.id, c]))
      const depth = new Map()
      const visiting = new Set()
      function calc(id) {
        if (depth.has(id)) return depth.get(id)
        if (visiting.has(id)) return 0
        visiting.add(id)
        const c = byId.get(id)
        let value = 0
        for (const dep of c?.dependencies || []) {
          if (byId.has(dep)) value = Math.max(value, calc(dep) + 1)
        }
        visiting.delete(id)
        depth.set(id, Math.min(value, 7))
        return depth.get(id)
      }
      for (const c of list) calc(c.id)
      const levels = []
      for (const c of list) {
        const d = depth.get(c.id) || 0
        ;(levels[d] || (levels[d] = [])).push(c)
      }
      const nodeW = 188
      const nodeH = 74
      const gapX = 64
      const gapY = 22
      const left = 26
      const top = 24
      const maxRows = Math.max(1, ...levels.map((l) => l.length || 0))
      const width = left * 2 + levels.length * nodeW + Math.max(0, levels.length - 1) * gapX
      const height = top * 2 + maxRows * nodeH + Math.max(0, maxRows - 1) * gapY
      const pos = new Map()
      levels.forEach((column, li) => {
        column.forEach((c, ri) => {
          const y = top + (maxRows - column.length) * (nodeH + gapY) / 2 + ri * (nodeH + gapY)
          pos.set(c.id, { x: left + li * (nodeW + gapX), y, c })
        })
      })
      const edgeColor = 'var(--dsw-alias-border-l3,rgba(255,255,255,.28))'
      return h('div', null,
        h('div', { className: 'cbt-mapwrap' },
          h('svg', { className: 'cbt-map', width, height, viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': '全书学习地图' },
            h('defs', null, h('marker', {
              id: 'cbt-arrow', markerWidth: 7, markerHeight: 7, refX: 6, refY: 3.5,
              orient: 'auto', markerUnits: 'strokeWidth',
            }, h('path', { d: 'M0,0 L7,3.5 L0,7 Z', fill: edgeColor }))),
            levels.map((column, li) => column.map((c, ri) => {
              const p = pos.get(c.id)
              return (c.dependencies || []).map((dep, di) => {
                const from = pos.get(dep)
                if (!from) return null
                const x1 = from.x + nodeW
                const y1 = from.y + nodeH / 2
                const x2 = p.x
                const y2 = p.y + nodeH / 2
                const mid = Math.max(30, (x2 - x1) * 0.45)
                return h('path', {
                  key: `${c.id}-${dep}-${di}`, d: `M${x1} ${y1} C${x1 + mid} ${y1}, ${x2 - mid} ${y2}, ${x2 - 5} ${y2}`,
                  fill: 'none', stroke: edgeColor, strokeWidth: 1.2, 'stroke-dasharray': c.tier === 'advanced' ? '4 4' : undefined,
                  'marker-end': 'url(#cbt-arrow)',
                })
              })
            })),
            levels.map((column, li) => column.map((c, ri) => {
              const p = pos.get(c.id)
              const tone = statusText(c)
              const fill = tone === '已掌握' ? 'var(--cbt-node-mastered-bg)' : tone === '学习中' || tone === '已完成' ? 'var(--cbt-node-learning-bg)' : 'var(--cbt-node-idle)'
              const stroke = tone === '已掌握' ? 'var(--cbt-node-mastered-border)' : tone === '学习中' || tone === '已完成' ? 'var(--cbt-node-learning-border)' : c.status !== 'analyzed' ? 'rgba(255,255,255,.1)' : 'var(--cbt-node-edge)'
              const title = c.title.length > 18 ? `${c.title.slice(0, 18)}…` : c.title
              return h('g', {
                key: c.id, className: 'cbt-node', onClick: () => onSelect?.(c),
                tabIndex: 0, role: 'button', 'aria-label': `第${c.ordinal}章 ${c.title}`,
                onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ') onSelect?.(c) },
              },
                h('rect', {
                  x: p.x, y: p.y, width: nodeW, height: nodeH, rx: 10,
                  fill, stroke: selectedId === c.id ? 'var(--dsw-alias-brand-primary,#5b8def)' : stroke,
                  strokeWidth: selectedId === c.id ? 2.2 : 1.2,
                }),
                h('text', { x: p.x + 12, y: p.y + 22, fill: 'var(--dsw-alias-label-primary,#e8edf7)', fontSize: 11.5, fontWeight: 650 }, `Ch.${c.ordinal}  ${title}`),
                h('text', { x: p.x + 12, y: p.y + 42, fill: 'var(--dsw-alias-label-tertiary,#8d99ab)', fontSize: 9.5 },
                  `${statusText(c)}${c.needsPractice ? ' · 实践' : ''}${c.tier ? ` · ${c.tier}` : ''}`),
                h('rect', { x: p.x + 12, y: p.y + 52, width: nodeW - 24, height: 5, rx: 3, fill: 'var(--dsw-alias-bg-layer-3,#202838)' }),
                h('rect', { x: p.x + 12, y: p.y + 52, width: Math.max(0, (nodeW - 24) * Math.min(100, c.mastery || 0) / 100), height: 5, rx: 3, fill: tone === '已掌握' ? 'var(--cbt-success)' : 'var(--cbt-warn)' }),
                h('text', { x: p.x + nodeW - 13, y: p.y + 69, fill: 'var(--dsw-alias-label-tertiary,#8d99ab)', fontSize: 9, textAnchor: 'end' }, `${Math.round(c.mastery || 0)}%`))
            })))),
        h('div', { className: 'cbt-legend' },
          [['已掌握', 'var(--cbt-success)'], ['学习中/已完成', 'var(--cbt-warn)'], ['待学习', 'var(--cbt-node-edge)'], ['待分析', 'rgba(255,255,255,.12)']].map(([label, color]) =>
            h('span', { key: label }, h('i', { style: { background: color } }), label)),
          h('span', null, '连线 = 章节前置依赖，虚线 = 进阶章节')))
    }

    function ChapterPath({ chapters, plan, selectedId, onSelect, onLearn, onImprove }) {
      const [filter, setFilter] = useState(plan ? 'plan' : 'all')
      const byId = Object.fromEntries((chapters || []).map((c) => [c.id, c]))
      const planOrder = useMemo(() => {
        const map = new Map()
        for (const unit of plan?.units || []) {
          if (unit.kind === 'study' && unit.chapterId && !map.has(unit.chapterId)) map.set(unit.chapterId, unit.ordinal)
        }
        return map
      }, [plan?.units])

      const available = (chapters || []).slice().sort((a, b) => {
        const pa = planOrder.get(a.id) ?? 9999
        const pb = planOrder.get(b.id) ?? 9999
        return pa - pb || a.ordinal - b.ordinal
      })
      const inPlan = (c) => planOrder.has(c.id)
      const filtered = available.filter((c) => {
        if (filter === 'plan') return inPlan(c)
        if (filter === 'pending') return c.studyStatus === 'not_started'
        if (filter === 'learning') return c.studyStatus === 'in_progress'
        if (filter === 'mastered') return c.studyStatus === 'completed' && c.mastery >= 80
        return true
      })
      const counts = {
        plan: available.filter(inPlan).length,
        all: available.length,
        pending: available.filter((c) => c.studyStatus === 'not_started').length,
        learning: available.filter((c) => c.studyStatus === 'in_progress').length,
        mastered: available.filter((c) => c.studyStatus === 'completed' && c.mastery >= 80).length,
      }
      const filters = [
        ['plan', `计划内 ${counts.plan}`],
        ['all', `全部 ${counts.all}`],
        ['pending', `未开始 ${counts.pending}`],
        ['learning', `学习中 ${counts.learning}`],
        ['mastered', `已掌握 ${counts.mastered}`],
      ]
      const selected = selectedId ? byId[selectedId] : null
      return h('div', { className: 'cbt-path-layout' },
        h('div', { className: 'cbt-path-listwrap' },
          h('div', { className: 'cbt-row', style: { marginBottom: 8 } },
            filters.map(([id, label]) => h('button', {
              key: id, className: `cbt-filter ${filter === id ? 'on' : ''}`.trim(),
              onClick: () => setFilter(id),
            }, label))),
          h('div', { className: 'cbt-path-list' },
            filtered.length === 0 ? h('div', { className: 'cbt-path-empty' }, '这个筛选下没有章节。') :
              filtered.map((c) => {
                const studyUnits = (plan?.units || []).filter((u) => u.kind === 'study' && u.chapterId === c.id)
                const done = studyUnits.filter((u) => u.status === 'completed').length
                const deps = (c.dependencies || []).map((id) => byId[id]?.ordinal).filter(Boolean)
                return h('button', {
                  key: c.id,
                  className: `cbt-path-row ${selectedId === c.id ? 'on' : ''}`.trim(),
                  onClick: () => onSelect(c),
                },
                  h('div', { className: 'cbt-path-marker' }, h('span', { className: `cbt-path-dot ${statusTone(c)}`.trim() })),
                  h('div', { className: 'cbt-path-main' },
                    h('div', { className: 'cbt-path-top' },
                      h('span', { className: 'cbt-path-title' }, `Ch.${c.ordinal}  ${c.title}`),
                      h(Pill, { tone: statusTone(c) }, statusText(c))),
                    h('div', { className: 'cbt-path-meta' },
                      c.startPage ? h('span', null, `p.${c.startPage}–${c.endPage}`) : null,
                      h('span', null, `掌握 ${Math.round(c.mastery || 0)}%`),
                      studyUnits.length ? h('span', null, `计划 ${done}/${studyUnits.length} 段`) : h('span', null, '未排入计划'),
                      c.needsPractice ? h('span', null, '需实践') : null,
                      deps.length ? h('span', null, `前置 Ch.${deps.join(',')}`) : null),
                    h('div', { className: 'cbt-progress' },
                      h('i', { style: { width: `${Math.min(100, c.mastery || 0)}%`, background: statusTone(c) === 'good' ? 'var(--cbt-grad-success)' : 'var(--cbt-grad-primary)' } }))),
                  h('span', { className: 'cbt-path-arrow' }, '›'))
              })),
        ),
        h('div', { className: 'cbt-path-side' },
          selected
            ? h(ChapterCard, {
              chapter: selected,
              chapters,
              onLearn: (c) => onLearn(c),
              onImprove: (c) => onImprove(c),
              onClose: () => onSelect(null),
            })
            : h('div', { className: 'cbt-path-empty' }, '从左侧选择章节，查看摘要、知识点、前置依赖，或直接开始学习。')))
    }

    function ChapterCard({ chapter, chapters, onLearn, onImprove, onClose }) {
      if (!chapter) return null
      const byId = Object.fromEntries((chapters || []).map((c) => [c.id, c]))
      return h('div', { className: 'cbt-chapter' },
        h('div', { className: 'cbt-row', style: { justifyContent: 'space-between' } },
          h('h3', null, `第 ${chapter.ordinal} 章 · ${chapter.title}`),
          h('div', { className: 'cbt-row' },
            h(Pill, { tone: statusTone(chapter) }, statusText(chapter)),
            h('button', { className: 'cbt-iconbtn', onClick: onClose, 'aria-label': '关闭章节详情' }, h(Icon, { name: 'close', size: 14 })))),
        h('div', { className: 'cbt-meta', style: { marginBottom: 8 } },
          chapter.startPage ? h('span', null, `第 ${chapter.startPage}${chapter.endPage && chapter.endPage !== chapter.startPage ? `–${chapter.endPage}` : ''} 页`) : null,
          h('span', null, `${chapter.charCount?.toLocaleString()} 字符`),
          chapter.difficulty ? h('span', null, `难度 ${chapter.difficulty}/5`) : null,
          chapter.tier ? h('span', null, chapter.tier) : null,
          h('span', null, `掌握度 ${Math.round(chapter.mastery || 0)}%`)),
        h('p', null, chapter.summary || '尚未分析。先让 AI 通读并分析全书。'),
        h('div', null, (chapter.coreTopics || []).map((t) => h('span', { className: 'cbt-tag', key: t }, t))),
        (chapter.keyPoints || []).length ? h('div', { style: { marginTop: 8 } },
          h('div', { className: 'cbt-k' }, '知识点'),
          h('div', { className: 'cbt-subtle', style: { lineHeight: 1.8 } }, chapter.keyPoints.map((p) => `• ${p}`).join('\n'))) : null,
        h('div', { className: 'cbt-row', style: { marginTop: 12 } },
          h(Button, { icon: 'play', onClick: () => onLearn(chapter), disabled: chapter.status !== 'analyzed' }, '学习本章'),
          h(Button, { variant: 'sec', icon: 'refresh', onClick: () => onImprove(chapter), disabled: chapter.status !== 'analyzed' }, chapter.mastery >= 80 ? '复习巩固' : '提升掌握度'),
          chapter.needsPractice ? h(Pill, { tone: 'warn' }, '建议编程实践') : null,
          (chapter.dependencies || []).length ? h('span', { className: 'cbt-subtle' }, `前置：${chapter.dependencies.map((id) => `Ch.${byId[id]?.ordinal ?? '?'}`).join('、')}`) : null),
        h('div', { className: 'cbt-subtle', style: { marginTop: 8, lineHeight: 1.6 } },
          '掌握度只来自真实问答记录；点「提升掌握度」会让 AI 针对本章薄弱点复习并重新提问。'))
    }

    function ImportPanel({ onImported, onCancel, busy, setBusy, showToast }) {
      const inputRef = useRef(null)
      const [over, setOver] = useState(false)
      const [pathValue, setPathValue] = useState('')
      const [showPath, setShowPath] = useState(false)
      async function upload(file) {
        if (!file) return
        if (!/\.(pdf|epub|md|markdown|txt)$/i.test(file.name)) {
          showToast('只支持 PDF / EPUB / Markdown / TXT')
          return
        }
        setBusy('import')
        try {
          const data = await api('/import-upload', {
            method: 'POST',
            headers: { 'x-filename': encodeURIComponent(file.name) },
            body: file,
          })
          showToast(data.duplicate ? '这本书已在书库中' : '导入成功，可以开始全书分析')
          await onImported(data.bookId)
        } catch (error) {
          showToast(error.message || '导入失败')
        } finally {
          setBusy('')
        }
      }
      async function importPath() {
        if (!pathValue.trim()) return
        setBusy('import')
        try {
          const data = await api('/import-path', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: pathValue.trim() }),
          })
          setPathValue('')
          showToast(data.duplicate ? '这本书已在书库中' : '导入成功，可以开始全书分析')
          await onImported(data.bookId)
        } catch (error) {
          showToast(error.message || '导入失败')
        } finally {
          setBusy('')
        }
      }
      return h('div', { className: 'cbt-empty' },
        h('div', { className: 'cbt-emptyicon' }, h(Icon, { name: 'book', size: 36 })),
        h('h2', null, '把一本书交给你的 AI 导师'),
        h('p', null, '导入后，AI 会先通读并分析整本书（记录真实覆盖率），再了解你的基础与目标，生成动态学习计划。'),
        h('div', {
          className: `cbt-drop ${over ? 'over' : ''}`.trim(),
          role: 'button', tabIndex: 0,
          onClick: () => inputRef.current?.click(),
          onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ') inputRef.current?.click() },
          onDragOver: (e) => { e.preventDefault(); setOver(true) },
          onDragLeave: () => setOver(false),
          onDrop: (e) => { e.preventDefault(); setOver(false); upload(e.dataTransfer?.files?.[0]) },
        },
          h('b', null, busy === 'import' ? '正在导入并解析…' : '点击选择，或把文件拖到这里'),
          h('span', null, '支持 PDF · EPUB · Markdown · TXT，单本文件最大 1 GB')),
        h('input', {
          ref: inputRef, type: 'file', accept: '.pdf,.epub,.md,.markdown,.txt', style: { display: 'none' },
          onChange: (e) => { const f = e.target.files?.[0]; e.target.value = ''; upload(f) },
        }),
        h('div', { className: 'cbt-row', style: { justifyContent: 'center' } },
          h(Button, { variant: 'sec', size: 'sm', onClick: () => inputRef.current?.click(), disabled: busy === 'import' }, busy === 'import' ? '解析中…' : '选择书籍文件'),
          h(Button, { variant: 'sec', size: 'sm', onClick: () => setShowPath((v) => !v) }, '从本地路径导入'),
          onCancel ? h(Button, { variant: 'sec', size: 'sm', onClick: onCancel }, '返回书库') : null),
        showPath ? h('div', { className: 'cbt-row', style: { width: 'min(560px,100%)' } },
          h('input', { className: 'cbt-input', placeholder: '例如 D:\\Books\\ThinkPython.pdf', value: pathValue, onChange: (e) => setPathValue(e.target.value), onKeyDown: (e) => { if (e.key === 'Enter') importPath() } }),
          h(Button, { onClick: importPath, disabled: !pathValue.trim() || busy === 'import' }, '导入')) : null,
        h('div', { className: 'cbt-subtle', style: { maxWidth: 540 } }, '书籍会复制到插件自己的目录；每本书拥有独立的计划、进度、笔记和复习记录。'))
    }

    function Overview({ data, onAnalyze, onStudy, onOpenPlan, onOpenProfile, busy }) {
      const book = data.book
      const cov = data.coverage
      const progress = data.progress
      const plan = data.plan
      const profile = data.profile
      const current = plan?.units?.find((u) => u.status === 'in_progress') || plan?.units?.find((u) => u.status === 'pending')
      const analysisDone = cov.complete && book.analysisStatus === 'complete'
      const dueReviewCount = (data.reviews || []).filter((r) => r.status === 'pending' && r.dueAt <= todayIso()).length
      return h('div', null,
        h('div', { className: 'cbt-ovtop' },
          h('div', { className: 'cbt-cover' }, (book.title || '?').slice(0, 1).toUpperCase()),
          h('div', { className: 'cbt-flex1' },
            h('h1', { className: 'cbt-h1' }, book.title),
            h('div', { className: 'cbt-meta' },
              h('span', null, book.author || '未知作者'),
              h('span', null, book.format?.toUpperCase()),
              h('span', null, book.pageCount ? `${book.pageCount} 页` : `${book.chapters} 节`),
              h('span', null, `${(book.wordCount || 0).toLocaleString()} 词/字`),
              book.language ? h('span', null, book.language === 'zh' ? '中文' : '英文') : null),
            h('div', { className: 'cbt-chiprow' },
              h(Pill, { tone: analysisDone ? 'good' : cov.analyzedChapters > 0 ? 'warn' : '' },
                analysisDone ? '全书已分析' : `已分析 ${cov.analyzedChapters}/${cov.totalChapters} 章`),
              plan ? h(Pill, { tone: plan.status === 'active' ? 'good' : plan.status === 'paused' ? 'warn' : '' },
                plan.status === 'draft' ? '计划待确认' : plan.status === 'active' ? '计划进行中' : plan.status === 'paused' ? '计划已暂停' : plan.status) : null,
              profile ? h(Pill, null, `每日 ${profile.dailyMinutes} 分钟`) : h(Pill, { tone: 'warn' }, '尚未填写学习背景')),
            h('div', { className: 'cbt-row', style: { marginTop: 12 } },
              !analysisDone ? h(Button, { icon: 'spark', onClick: onAnalyze, disabled: busy }, cov.complete ? '生成全书结论' : '让 AI 分析全书')
                : !profile ? h(Button, { icon: 'spark', onClick: onOpenProfile }, '填写学习背景')
                  : !plan ? h(Button, { icon: 'spark', onClick: onOpenPlan }, '让 AI 制定学习计划')
                    : plan.status === 'draft' ? h(Button, { icon: 'check', onClick: onOpenPlan }, '查看并确认计划')
                      : h(Button, { icon: 'play', onClick: onStudy, disabled: plan.status === 'paused' }, `开始学习${current ? ` · ${current.title}` : ''}`),
              plan?.status === 'paused' ? h(Button, { variant: 'sec', onClick: onOpenPlan }, '查看计划') : null)),
          h('div', { className: 'cbt-card', style: { width: 190, flex: '0 0 auto' } },
            h('div', { className: 'cbt-ringrow', style: { justifyContent: 'center' } },
              h(Ring, { value: cov.percent, label: '分析覆盖', size: 86 })),
            h('div', { className: 'cbt-subtle', style: { textAlign: 'center', marginTop: 6 } },
              `${cov.analyzedChapters}/${cov.totalChapters} 章 · ${cov.analyzedChunks}/${cov.totalChunks} 块`))),
        !analysisDone ? h('div', { className: 'cbt-section' },
          h('div', { className: 'cbt-note' },
            cov.complete ? '章节已 100% 分析完，还差最后一步：让 AI 生成全书结论（主题、结构、阅读建议）。'
              : book.analysisStatus === 'pending' ? '这本书还没有开始分析。点击「让 AI 分析全书」，AI 会分批读取真实原文，逐章保存分析；覆盖率未到 100% 前不会开始讲课。'
                : '分析进行中。AI 会继续读取剩余章节；已解析内容不会丢失。')) : null,
        dueReviewCount > 0 ? h('div', { className: 'cbt-section' },
          h('div', { className: 'cbt-note' },
            `今天有 ${dueReviewCount} 个章节到了复习时间。点「开始学习」时 AI 会先做 10 分钟提取复习，再进入新内容。`)) : null,
        h('div', { className: 'cbt-section cbt-grid' },
          h(Stat, { label: '学习时长', value: fmtMin(progress.totalMinutes), sub: '真实完成记录' }),
          h(Stat, { label: '章节完成率', value: `${progress.chapterCompletion}`, suffix: '%', sub: `${progress.completedChapters}/${progress.totalChapters} 章` }),
          h(Stat, { label: '知识点掌握率', value: `${Math.round((progress.masteredPoints / Math.max(1, progress.knowledgePoints)) * 100)}`, suffix: '%', sub: `${progress.masteredPoints}/${progress.knowledgePoints} 个知识点` }),
          h(Stat, { label: '预计完成', value: data.estimated?.date ? fmtDate(data.estimated.date) : '—', sub: data.estimated?.basis || '需更多学习记录' })),
        h('div', { className: 'cbt-section cbt-cols' },
          h('div', { className: 'cbt-card' },
            h('div', { className: 'cbt-secthead' },
              h('div', { className: 'cbt-secttitle' }, '当前学习任务'),
              plan ? h('span', { className: 'cbt-subtle' }, `计划 v${plan.version}`) : null),
            current ? h('div', { className: 'cbt-unit current' },
              h('div', { className: `cbt-dot ${current.status === 'completed' ? 'done' : current.kind}` }),
              h('div', { style: { flex: 1 } },
                h('div', { className: 'cbt-unitname' }, current.title),
                h('div', { className: 'cbt-unitmeta' },
                  h('span', null, kindLabel(current.kind)),
                  h('span', null, fmtMin(current.minutes)),
                  h('span', null, current.scheduledDate ? fmtFullDate(current.scheduledDate) : '未排期'))))
              : h('div', { className: 'cbt-subtle' }, plan ? '计划任务已全部完成。' : '确认计划后，这里会显示当前任务。'),
            current ? h('div', { className: 'cbt-row', style: { marginTop: 10 } },
              h(Button, { size: 'sm', icon: 'play', onClick: onStudy }, '继续这次学习')) : null),
          h('div', { className: 'cbt-card' },
            h('div', { className: 'cbt-secthead' }, h('div', { className: 'cbt-secttitle' }, '全书阅读进度')),
            h('div', { className: 'cbt-row', style: { justifyContent: 'space-between', marginBottom: 6 } },
              h('span', { className: 'cbt-subtle' }, '章节完成'), h('b', null, `${progress.chapterCompletion}%`)),
            h('div', { className: 'cbt-progress' }, h('i', { style: { width: `${progress.chapterCompletion}%` } })),
            h('div', { className: 'cbt-row', style: { justifyContent: 'space-between', margin: '12px 0 6px' } },
              h('span', { className: 'cbt-subtle' }, '知识点掌握'), h('b', null, `${Math.round((progress.masteredPoints / Math.max(1, progress.knowledgePoints)) * 100)}%`)),
            h('div', { className: 'cbt-progress' }, h('i', { style: { width: `${(progress.masteredPoints / Math.max(1, progress.knowledgePoints)) * 100}%`, background: 'var(--cbt-grad-success)' } })),
            h('div', { className: 'cbt-meta', style: { marginTop: 10 } },
              h('span', null, `待复习 ${data.reviews.filter((r) => r.status === 'pending').length} 项`),
              h('span', null, `已完成 ${progress.completedChapters} 章`)))),
        book.thesis ? h('div', { className: 'cbt-section cbt-card' },
          h('div', { className: 'cbt-secttitle' }, '全书分析结论'),
          h('p', { className: 'cbt-subtle', style: { margin: '7px 0 0', lineHeight: 1.7 } }, book.thesis),
          book.structureSummary ? h('p', { className: 'cbt-subtle', style: { margin: '8px 0 0', lineHeight: 1.7 } }, book.structureSummary) : null) : null,
        h('div', { className: 'cbt-section' },
          h('div', { className: 'cbt-secthead' }, h('div', { className: 'cbt-secttitle' }, '最近笔记')),
          data.notes?.length ? h('div', { className: 'cbt-list' }, data.notes.slice(0, 4).map((n) =>
            h('div', { className: 'cbt-card', key: n.id },
              h('div', { className: 'cbt-subtle' }, n.content),
              h('div', { className: 'cbt-meta', style: { marginTop: 5 } }, h('span', null, fmtDate(n.createdAt))))))
            : h('div', { className: 'cbt-subtle' }, '学习过程中让 AI 帮你记笔记。')))
    }

    function PlanView({ data, onConfirm, onReplan, onPause, onProfile, onStudy, busy, setBusy, showToast, sessionId }) {
      const plan = data.plan
      const profile = data.profile
      const [daily, setDaily] = useState(profile?.dailyMinutes || 45)
      const [reason, setReason] = useState('')
      const [editingProfile, setEditingProfile] = useState(!profile)
      const [formError, setFormError] = useState('')
      const [reminderTime, setReminderTime] = useState('20:00')
      const [reminderPreset, setReminderPreset] = useState('study')
      const [form, setForm] = useState({
        background: profile?.background || '',
        goal: profile?.goal || '',
        targetLevel: profile?.targetLevel || '',
        dailyMinutes: profile?.dailyMinutes || 45,
        learningStyle: profile?.learningStyle || 'balanced',
        deadline: profile?.deadline || '',
      })
      useEffect(() => {
        if (profile) {
          setDaily(profile.dailyMinutes)
          setForm({
            background: profile.background || '', goal: profile.goal || '',
            targetLevel: profile.targetLevel || '', dailyMinutes: profile.dailyMinutes,
            learningStyle: profile.learningStyle || 'balanced', deadline: profile.deadline || '',
          })
        }
      }, [profile?.updatedAt])
      async function saveProfile(thenGenerate) {
        if (!form.background.trim() || !form.goal.trim()) {
          setFormError('请先填写「你目前的相关基础」和「为什么想读这本书」，这两项是必填的。')
          return
        }
        setFormError('')
        setBusy('profile')
        try {
          await api('/profile', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ bookId: data.book.id, ...form }),
          })
          setEditingProfile(false)
          showToast('学习背景已保存，正在让 AI 制定计划')
          await onProfile()
          if (thenGenerate) onStudy('generate-plan')
        } catch (error) {
          setFormError(error.message || '保存失败，请检查网络后重试')
          showToast(error.message || '保存失败')
        } finally {
          setBusy('')
        }
      }
      const groups = useMemo(() => {
        const map = new Map()
        for (const unit of plan?.units || []) {
          const key = unit.scheduledDate || '未排期'
          if (!map.has(key)) map.set(key, [])
          map.get(key).push(unit)
        }
        return [...map.entries()]
      }, [plan?.units])

      async function createReminder() {
        setBusy('reminder')
        try {
          await api('/reminder', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              bookId: data.book.id,
              kind: 'daily',
              preset: reminderPreset,
              time: reminderTime,
              sessionId,
            }),
          })
          showToast('提醒已创建，可通过 DSH Schedule 管理')
          await onProfile()
        } catch (error) {
          showToast(error.message || '创建提醒失败')
        } finally {
          setBusy('')
        }
      }
      async function toggleReminder(reminder) {
        setBusy('reminder')
        try {
          await api('/reminder/toggle', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ bookId: data.book.id, reminderId: reminder.id, active: reminder.scheduleStatus !== 'active' }),
          })
          await onProfile()
        } catch (error) {
          showToast(error.message || '操作提醒失败')
        } finally {
          setBusy('')
        }
      }
      async function deleteReminder(reminder) {
        setBusy('reminder')
        try {
          await api('/reminder/delete', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ bookId: data.book.id, reminderId: reminder.id }),
          })
          await onProfile()
        } catch (error) {
          showToast(error.message || '删除提醒失败')
        } finally {
          setBusy('')
        }
      }

      const reminders = data.reminders || []
      const remindersCard = h('div', { className: 'cbt-card', style: { marginTop: 12 } },
        h('div', { className: 'cbt-secttitle' }, '学习提醒'),
        h('div', { className: 'cbt-subtle', style: { margin: '6px 0 8px' } }, '使用 DSH 原生 Schedule；DSH 打开时真正执行。'),
        h('div', { className: 'cbt-row' },
          h('select', {
            className: 'cbt-select', style: { width: 108 }, value: reminderPreset,
            onChange: (e) => setReminderPreset(e.target.value),
          },
            h('option', { value: 'study' }, '每日学习'), h('option', { value: 'review' }, '错题复习'),
            h('option', { value: 'test' }, '阶段测试'), h('option', { value: 'weekly_report' }, '每周报告')),
          h('input', { className: 'cbt-input', style: { width: 88 }, type: 'time', value: reminderTime, onChange: (e) => setReminderTime(e.target.value) }),
          h(Button, { size: 'sm', onClick: createReminder, disabled: busy === 'reminder' }, '创建')),
        reminders.length
          ? h('div', { className: 'cbt-list', style: { marginTop: 8 } }, reminders.map((r) => h('div', { className: 'cbt-unit', key: r.id },
            h('div', { className: 'cbt-dot study' }),
            h('div', { style: { flex: 1 } },
              h('div', { className: 'cbt-unitname' }, r.title),
              h('div', { className: 'cbt-unitmeta' },
                h('span', null, presetLabel(r.kind)),
                h('span', null, r.scheduleStatus === 'active' ? '生效中' : r.scheduleStatus === 'paused' ? '已暂停' : r.scheduleStatus || '未知'),
                r.scheduledAt ? h('span', null, new Date(r.scheduledAt).toLocaleString()) : null),
              h('div', { className: 'cbt-row', style: { marginTop: 6 } },
                h('button', { className: 'cbt-btn sec sm', onClick: () => toggleReminder(r) }, r.scheduleStatus === 'active' ? '暂停' : '继续'),
                h('button', { className: 'cbt-btn danger sm', onClick: () => deleteReminder(r) }, '删除')))))) 
          : null)
      if (!profile || editingProfile) {
        return h('div', null,
          h('h1', { className: 'cbt-h1', style: { fontSize: 18 } }, profile ? '修改学习背景' : '先了解你，再制定计划'),
          h('p', { className: 'cbt-subtle', style: { marginBottom: 14 } }, '这些答案会决定章节顺序、时间分配和实践比例。计划不会写死，之后可以随时调整。'),
          h('div', { className: 'cbt-card' },
            h('div', { className: 'cbt-form' },
              h('div', { className: 'cbt-field full' }, h('label', null, '你目前的相关基础 *'), h('textarea', { className: 'cbt-textarea', value: form.background, onChange: (e) => setForm({ ...form, background: e.target.value }), placeholder: '例如：会一点 Python，学过数据结构，没写过大型项目' })),
              h('div', { className: 'cbt-field full' }, h('label', null, '为什么想读这本书 / 最想解决什么 *'), h('textarea', { className: 'cbt-textarea', value: form.goal, onChange: (e) => setForm({ ...form, goal: e.target.value }), placeholder: '例如：为了能做后端项目，想真正理解算法和系统设计' })),
              h('div', { className: 'cbt-field' }, h('label', null, '希望达到的程度'), h('input', { className: 'cbt-input', value: form.targetLevel, onChange: (e) => setForm({ ...form, targetLevel: e.target.value }), placeholder: '了解 / 能做题 / 能做项目' })),
              h('div', { className: 'cbt-field' }, h('label', null, '每天能投入（分钟）'), h('input', { className: 'cbt-input', type: 'number', min: 10, max: 720, value: form.dailyMinutes, onChange: (e) => setForm({ ...form, dailyMinutes: Number(e.target.value) }) })),
              h('div', { className: 'cbt-field' }, h('label', null, '偏好'), h('select', { className: 'cbt-select', value: form.learningStyle, onChange: (e) => setForm({ ...form, learningStyle: e.target.value }) },
                h('option', { value: 'balanced' }, '理论 + 实践平衡'), h('option', { value: 'theory' }, '先讲透理论'), h('option', { value: 'practice' }, '多动手实践'))),
              h('div', { className: 'cbt-field' }, h('label', null, '完成期限（可选）'), h('input', { className: 'cbt-input', type: 'date', min: todayIso(), value: form.deadline, onChange: (e) => setForm({ ...form, deadline: e.target.value }) }))),
            formError ? h('div', { className: 'cbt-err', role: 'alert', style: { marginTop: 10 } }, formError) : null,
            h('div', { className: 'cbt-row', style: { marginTop: 12 } },
              h(Button, { onClick: () => saveProfile(!profile), disabled: busy === 'profile' }, busy === 'profile' ? '保存中…' : profile ? '保存学习背景' : '保存并让 AI 制定计划'),
              profile ? h(Button, { variant: 'sec', onClick: () => setEditingProfile(false) }, '返回计划') : null,
              h('span', { className: 'cbt-subtle' }, '带 * 的两项必填。AI 会结合全书分析结果生成草稿，确认前不会开始。'))))
      }
      if (!plan) {
        return h('div', { className: 'cbt-card' },
          h('div', { className: 'cbt-secttitle' }, '学习背景已就绪'),
          h('p', { className: 'cbt-subtle', style: { lineHeight: 1.7 } }, `${profile.background} · ${profile.goal} · 每日 ${profile.dailyMinutes} 分钟`),
          h('div', { className: 'cbt-row', style: { marginTop: 10 } },
            h(Button, { icon: 'spark', onClick: () => onStudy('generate-plan') }, '让 AI 生成学习计划'),
            h(Button, { variant: 'sec', onClick: () => setEditingProfile(true) }, '修改背景')))
      }
      return h('div', null,
        h('div', { className: 'cbt-row', style: { justifyContent: 'space-between', marginBottom: 10 } },
          h('div', null,
            h('h1', { className: 'cbt-h1', style: { fontSize: 18 } }, '个性化学习计划'),
            h('div', { className: 'cbt-meta' },
              h('span', null, `版本 v${plan.version}`),
              h('span', null, plan.status === 'draft' ? '等待你确认' : plan.status === 'active' ? '进行中' : plan.status === 'paused' ? '已暂停' : plan.status),
              h('span', null, `${plan.days.length} 天`),
              h('span', null, fmtMin(plan.totalMinutes)),
              h('span', null, `完成 ${plan.summary.completion}%`))),
          h('div', { className: 'cbt-row' },
            plan.status === 'draft' ? h(Button, { icon: 'check', onClick: onConfirm, disabled: busy }, '确认计划并开始') : null,
            plan.status === 'active' ? h(Button, { variant: 'sec', icon: 'pause', onClick: () => onPause(true) }, '暂停计划') : null,
            plan.status === 'paused' ? h(Button, { icon: 'play', onClick: () => onPause(false) }, '继续计划') : null,
            plan.status === 'active' ? h(Button, { icon: 'play', onClick: () => onStudy('study') }, '开始学习') : null)),
        h('div', { className: 'cbt-card', style: { marginBottom: 12 } },
          h('div', { className: 'cbt-k' }, '计划依据'),
          h('div', { className: 'cbt-subtle', style: { lineHeight: 1.75 } }, plan.rationale || '—'),
          h('div', { className: 'cbt-meta', style: { marginTop: 8 } },
            h('span', null, `每日 ${profile.dailyMinutes} 分钟`),
            h('span', null, profile.learningStyle === 'practice' ? '偏实践' : profile.learningStyle === 'theory' ? '偏理论' : '理论实践平衡'),
            plan.preferences?.deadline ? h('span', null, `期限 ${plan.preferences.deadline}`) : null)),
        h('div', { className: 'cbt-cols' },
          h('div', null, groups.map(([day, units]) => h('div', { className: 'cbt-day', key: day },
            h('div', { className: 'cbt-dayhead' }, fmtFullDate(day), h('span', null, `· ${units.reduce((sum, u) => sum + u.minutes, 0)} 分钟`)),
            h('div', { className: 'cbt-list' }, units.map((u) => h('div', { className: `cbt-unit ${u.status === 'in_progress' ? 'current' : ''}`.trim(), key: u.id },
              h('div', { className: `cbt-dot ${u.status === 'completed' ? 'done' : u.kind}` }),
              h('div', { style: { flex: 1 } },
                h('div', { className: 'cbt-unitname' }, u.title),
                h('div', { className: 'cbt-unitmeta' },
                  h('span', null, kindLabel(u.kind)), h('span', null, fmtMin(u.minutes)),
                  u.status === 'completed' ? h('span', null, '已完成') : u.status === 'in_progress' ? h('span', null, '进行中') : null)))))))),
          h('div', null,
            h('div', { className: 'cbt-card', style: { marginBottom: 12 } },
              h('div', { className: 'cbt-secttitle' }, '动态调整'),
              h('p', { className: 'cbt-subtle', style: { margin: '6px 0 10px' } }, '时间变了、学得快/慢、或目标改变时，重新安排后续任务。原计划会保存在调整记录里。'),
              h('div', { className: 'cbt-field' }, h('label', null, '新的每日学习时间（分钟）'), h('input', { className: 'cbt-input', type: 'number', min: 10, max: 720, value: daily, onChange: (e) => setDaily(Number(e.target.value)) })),
              h('div', { className: 'cbt-field', style: { marginTop: 8 } }, h('label', null, '调整原因'), h('input', { className: 'cbt-input', value: reason, onChange: (e) => setReason(e.target.value), placeholder: '例如：这周开始每天只有 30 分钟' })),
              h('div', { className: 'cbt-row', style: { marginTop: 10 } },
                h(Button, { size: 'sm', onClick: () => onReplan({ dailyMinutes: daily, reason }), disabled: busy || !reason.trim() }, '重新排期'),
                h(Button, { variant: 'sec', size: 'sm', onClick: () => setEditingProfile(true) }, '修改学习目标'))),
            h('div', { className: 'cbt-card' },
              h('div', { className: 'cbt-secttitle' }, '计划状态'),
              h('div', { className: 'cbt-subtle', style: { marginTop: 6, lineHeight: 1.8 } },
                `任务 ${plan.summary.completedUnits}/${plan.summary.units} 完成 · 已投入 ${fmtMin(plan.summary.completedMinutes)}`),
              h('div', { className: 'cbt-progress', style: { marginTop: 8 } }, h('i', { style: { width: `${plan.summary.completion}%` } }))),
            remindersCard)))
    }

    function DataView({ data, showToast }) {
      const cov = data.coverage
      const progress = data.progress
      const points = data.knowledgePoints || []
      const weak = points.filter((p) => p.attempts > 0 && p.mastery < 60).slice(0, 8)
      const reviews = data.reviews || []
      const due = reviews.filter((r) => r.status === 'pending')
      const masteredPct = Math.round((progress.masteredPoints / Math.max(1, progress.knowledgePoints)) * 100)
      const reviewPct = reviews.length ? Math.round((reviews.filter((r) => r.status === 'completed').length / reviews.length) * 100) : 0

      const stats = h('div', { className: 'cbt-grid' },
        h(Stat, { label: '总学习时间', value: fmtMin(progress.totalMinutes), sub: '来自实际完成记录' }),
        h(Stat, { label: '章节完成率', value: `${progress.chapterCompletion}`, suffix: '%', sub: `${progress.completedChapters}/${progress.totalChapters}` }),
        h(Stat, { label: '知识点掌握率', value: `${masteredPct}`, suffix: '%', sub: `${progress.masteredPoints}/${progress.knowledgePoints}` }),
        h(Stat, { label: '复习完成率', value: `${reviewPct}`, suffix: '%', sub: `${due.length} 项待复习` }))

      const masteryCard = h('div', { className: 'cbt-card' },
        h('div', { className: 'cbt-secthead' },
          h('div', { className: 'cbt-secttitle' }, '掌握度总览'),
          h('span', { className: 'cbt-subtle' }, '基于问答与练习')),
        h('div', { className: 'cbt-ringrow' },
          h(Ring, { value: progress.mastery, label: '章节掌握', size: 104, color: 'var(--cbt-success)' }),
          h(Ring, { value: masteredPct, label: '知识点', size: 104, color: 'var(--cbt-accent)' }),
          h(Ring, { value: cov.percent, label: '分析覆盖', size: 104, color: 'var(--cbt-accent-2)' })),
        h('div', { className: 'cbt-note', style: { marginTop: 12 } },
          '掌握度只来自 book_assess 记录的真实问答，不按阅读时长推算。'))

      const estimateCard = h('div', { className: 'cbt-card' },
        h('div', { className: 'cbt-secthead' },
          h('div', { className: 'cbt-secttitle' }, '预计完成时间'),
          h(Pill, { tone: 'warn' }, '估算值')),
        h('div', { className: 'cbt-v', style: { fontSize: 26 } }, data.estimated?.date ? fmtFullDate(data.estimated.date) : '—'),
        h('div', { className: 'cbt-subtle', style: { marginTop: 6, lineHeight: 1.65 } }, data.estimated?.basis || '需要更多学习记录'),
        data.estimated?.remainingMinutes ? h('div', { className: 'cbt-meta', style: { marginTop: 8 } },
          h('span', null, `剩余 ${fmtMin(data.estimated.remainingMinutes)}`),
          h('span', null, `近期日均 ${data.estimated.dailyMinutes} 分钟`)) : null,
        h('div', { className: 'cbt-progress', style: { marginTop: 12 } },
          h('i', { style: { width: `${progress.chapterCompletion}%` } })))

      const heatCard = h('div', { className: 'cbt-section cbt-card' },
        h('div', { className: 'cbt-secthead' },
          h('div', { className: 'cbt-secttitle' }, '学习日历'),
          h('span', { className: 'cbt-subtle' }, `最近 120 天 · 连续 ${data.streak || 0} 天`)),
        h(Heatmap, { days: data.calendar || [] }))

      const trendCard = h('div', { className: 'cbt-card' },
        h('div', { className: 'cbt-secthead' }, h('div', { className: 'cbt-secttitle' }, '每周学习趋势')),
        h(WeeklyTrend, { items: data.weeklyTrend || [] }))

      async function explainPoint(point) {
        try {
          const r = await api(`/point-history?bookId=${encodeURIComponent(data.book.id)}&pointId=${encodeURIComponent(point.id)}`)
          showToast(r.reason || '暂无复习原因')
        } catch (error) {
          showToast(error.message || '读取复习原因失败')
        }
      }

      const weakRows = weak.map((p) => h('button', {
        type: 'button', className: 'cbt-weakrow', key: p.id, title: '点击查看为什么需要复习',
        onClick: () => explainPoint(p),
        style: { width: '100%', border: 0, background: 'none', color: 'inherit', font: 'inherit', textAlign: 'left', cursor: 'pointer' },
      },
        h('span', null, p.title),
        h('span', { style: { color: 'var(--dsw-alias-state-warn-primary,#e6a23c)' } }, `${Math.round(p.mastery)}%`)))

      const weakCard = h('div', { className: 'cbt-card' },
        h('div', { className: 'cbt-secthead' }, h('div', { className: 'cbt-secttitle' }, '待复习知识点')),
        weak.length
          ? h('div', { className: 'cbt-weak' }, weakRows)
          : h('div', { className: 'cbt-subtle' }, due.length ? `${due.length} 个章节待复习，完成一次问答后会更新。` : '暂无薄弱知识点。'))

      const barCard = h('div', { className: 'cbt-section cbt-card' },
        h('div', { className: 'cbt-secthead' }, h('div', { className: 'cbt-secttitle' }, '章节掌握度')),
        h(BarChart, { chapters: data.chapters }))

      const reviewRows = due.slice(0, 8).map((r) => {
        const ch = (data.chapters || []).find((c) => c.id === r.chapterId)
        return h('div', { className: 'cbt-weakrow', key: r.id, title: r.reason || '' },
          h('span', null, ch ? `Ch.${ch.ordinal} ${ch.title}` : r.chapterId),
          h('span', null, fmtFullDate(r.dueAt)))
      })
      const reviewCard = h('div', { className: 'cbt-section cbt-card' },
        h('div', { className: 'cbt-secthead' }, h('div', { className: 'cbt-secttitle' }, '复习队列')),
        due.length
          ? h('div', { className: 'cbt-list' }, reviewRows)
          : h('div', { className: 'cbt-subtle' }, '暂无到期复习。完成一次掌握度评估后会自动安排。'))

      return h('div', null,
        stats,
        h('div', { className: 'cbt-section cbt-cols' }, masteryCard, estimateCard),
        heatCard,
        h('div', { className: 'cbt-section cbt-cols' }, trendCard, weakCard),
        barCard,
        reviewCard)
    }

    const THEME_KEY = 'cs-book-tutor-theme'
    const THEMES = [
      { id: 'reze', label: '紫夜' },
      { id: 'eva01', label: '紫电' },
      { id: 'rei', label: '冷白' },
      { id: 'saber', label: '金蓝' },
      { id: 'spirited', label: '灯夜' },
      { id: 'ghost', label: '义体蓝' },
      { id: 'frieren', label: '森绿' },
      { id: 'eyecare', label: '护眼' },
      { id: 'native', label: '原生深色' },
    ]
    function readTheme() {
      try {
        const saved = localStorage.getItem(THEME_KEY)
        if (THEMES.some((item) => item.id === saved)) return saved
      } catch { /* storage may be unavailable */ }
      return 'reze'
    }

    function ToolsView({ data, onRefresh, onDeleted, onOpenChapter, showToast }) {
      const [query, setQuery] = useState('')
      const [results, setResults] = useState(null)
      const [searching, setSearching] = useState(false)
      const [noteText, setNoteText] = useState('')
      const [noteChapter, setNoteChapter] = useState('')
      const [saving, setSaving] = useState(false)
      const [noteImages, setNoteImages] = useState([])
      const [imageBusy, setImageBusy] = useState(false)
      const noteImageInput = useRef(null)

      async function addImages(files) {
        const images = [...files].filter((f) => f && f.type && f.type.startsWith('image/'))
        if (!images.length) return
        if (noteImages.length + images.length > 4) {
          showToast('一条笔记最多放 4 张截图')
          return
        }
        setImageBusy(true)
        try {
          const converted = []
          for (const file of images.slice(0, 4 - noteImages.length)) {
            converted.push(await compressImageFile(file))
          }
          setNoteImages((current) => [...current, ...converted])
        } catch (error) {
          showToast(error.message || '截图读取失败')
        } finally {
          setImageBusy(false)
        }
      }

      function handlePaste(event) {
        const items = event.clipboardData?.items || []
        const files = []
        for (const item of items) {
          if (item.kind === 'file') {
            const file = item.getAsFile()
            if (file && file.type.startsWith('image/')) files.push(file)
          }
        }
        if (files.length) {
          event.preventDefault()
          addImages(files)
        }
      }

      async function search() {
        const q = query.trim()
        if (!q) return
        setSearching(true)
        try {
          const r = await api(`/search?bookId=${encodeURIComponent(data.book.id)}&q=${encodeURIComponent(q)}`)
          setResults(r.results || [])
        } catch (error) {
          showToast(error.message || '搜索失败')
        } finally {
          setSearching(false)
        }
      }

      async function saveNote() {
        if (!noteText.trim() && noteImages.length === 0) {
          showToast('先写一点文字，或贴一张截图')
          return
        }
        setSaving(true)
        try {
          await api('/note', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              bookId: data.book.id,
              chapterId: noteChapter || null,
              content: noteText.trim(),
              tags: [],
              images: noteImages,
            }),
          })
          setNoteText('')
          setNoteChapter('')
          setNoteImages([])
          await onRefresh()
          showToast('笔记已保存')
        } catch (error) {
          showToast(error.message || '保存笔记失败')
        } finally {
          setSaving(false)
        }
      }

      async function deleteNote(note) {
        if (!window.confirm('删除这条笔记？')) return
        try {
          await api('/note/delete', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ bookId: data.book.id, noteId: note.id }),
          })
          await onRefresh()
        } catch (error) {
          showToast(error.message || '删除笔记失败')
        }
      }

      async function deleteBook() {
        if (!window.confirm(`确定删除《${data.book.title}》？书籍文件、分析、计划、笔记和进度都会从本机删除，不能撤销。`)) return
        try {
          await api('/delete-book', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ bookId: data.book.id }),
          })
          showToast('书籍已删除')
          await onDeleted()
        } catch (error) {
          showToast(error.message || '删除失败')
        }
      }

      const chapterName = (id) => (data.chapters || []).find((c) => c.id === id)?.title || ''

      return h('div', null,
        h('div', { className: 'cbt-section cbt-card' },
          h('div', { className: 'cbt-secttitle' }, '省 token 学习建议'),
          h('div', { className: 'cbt-subtle', style: { marginTop: 6, lineHeight: 1.8 } },
            '• 每学完一个单元，开一个新会话继续，避免整段历史每次重发。',
            h('br'),
            '• 默认只让 AI 取 2200 字原文；需要细节时再让它用 book_read 读指定页。',
            h('br'),
            '• 现在 book_start 不再重复返回 75 个计划任务，book_library 默认也只返回压缩状态。',
            h('br'),
            '• 让 AI 一次只问 1 个问题，回答后再评估；比一次问 5 个更省。')),
        h('div', { className: 'cbt-grid' },
          h('div', { className: 'cbt-card' },
            h('div', { className: 'cbt-secttitle' }, '书内搜索'),
            h('p', { className: 'cbt-subtle', style: { margin: '6px 0 9px' } }, '搜原文关键词；结果显示章节、页码和片段。'),
            h('div', { className: 'cbt-row' },
              h('input', {
                className: 'cbt-input', style: { flex: 1, minWidth: 160 }, value: query,
                placeholder: '例如：虚函数 / 内存泄漏 / const',
                onChange: (e) => setQuery(e.target.value),
                onKeyDown: (e) => { if (e.key === 'Enter') search() },
              }),
              h(Button, { size: 'sm', icon: 'search', onClick: search, disabled: searching }, searching ? '搜索中…' : '搜索')),
            results === null ? null : h('div', { className: 'cbt-list', style: { marginTop: 10 } },
              results.length === 0 ? h('div', { className: 'cbt-subtle' }, '没有找到匹配内容。') :
                results.map((r, idx) => h('button', {
                  key: `${r.chunkId || 'title'}-${idx}`,
                  className: 'cbt-card click',
                  style: { textAlign: 'left', color: 'inherit', font: 'inherit' },
                  onClick: () => onOpenChapter(r.chapterId),
                },
                  h('div', { className: 'cbt-unitname' }, r.chapterTitle),
                  h('div', { className: 'cbt-unitmeta' },
                    h('span', null, r.pageStart ? `第 ${r.pageStart}${r.pageEnd && r.pageEnd !== r.pageStart ? `–${r.pageEnd}` : ''} 页` : '标题匹配')),
                  h('div', { className: 'cbt-subtle', style: { marginTop: 5, lineHeight: 1.6 } }, r.snippet))))),
          h('div', { className: 'cbt-card' },
            h('div', { className: 'cbt-secttitle' }, '我的笔记'),
            h('p', { className: 'cbt-subtle', style: { margin: '6px 0 9px' } }, '笔记会随书保存；也可以让 AI 在学习时帮你记。'),
            h('select', { className: 'cbt-select', value: noteChapter, onChange: (e) => setNoteChapter(e.target.value) },
              h('option', { value: '' }, '整本书（不绑定章节）'),
              (data.chapters || []).map((c) => h('option', { key: c.id, value: c.id }, `第${c.ordinal}章 ${c.title}`))),
            h('textarea', {
              className: 'cbt-textarea', style: { marginTop: 8 }, value: noteText,
              placeholder: '写理解、易错点，或直接粘贴 iPad 手写笔记的截图…',
              onChange: (e) => setNoteText(e.target.value),
              onPaste: handlePaste,
            }),
            noteImages.length
              ? h('div', { className: 'cbt-note-images' }, noteImages.map((src, idx) => h('div', { className: 'cbt-note-thumb', key: idx },
                h('img', { src, alt: `截图 ${idx + 1}` }),
                h('button', { type: 'button', onClick: () => setNoteImages((current) => current.filter((_, i) => i !== idx)), 'aria-label': '移除截图' }, '×'))))
              : null,
            h('div', { className: 'cbt-row', style: { marginTop: 8 } },
              h(Button, { variant: 'sec', size: 'sm', icon: 'plus', onClick: () => noteImageInput.current?.click(), disabled: imageBusy || noteImages.length >= 4 }, imageBusy ? '处理截图…' : '添加截图/图片'),
              h('input', {
                ref: noteImageInput, type: 'file', accept: 'image/*', multiple: true, hidden: true,
                onChange: (e) => { const files = e.target.files; e.target.value = ''; addImages(files || []) },
              }),
              h(Button, { size: 'sm', onClick: saveNote, disabled: saving }, saving ? '保存中…' : '保存笔记')),
            h('div', { className: 'cbt-subtle', style: { marginTop: 6, lineHeight: 1.6 } },
              'iPad：在 GoodNotes/备忘录手写后截图，长按输入框粘贴；或点「添加截图/图片」。一条笔记最多 4 张。')),
        ),
        h('div', { className: 'cbt-section cbt-card' },
          h('div', { className: 'cbt-secthead' },
            h('div', { className: 'cbt-secttitle' }, `已有笔记 · ${(data.notes || []).length}`),
            h('span', { className: 'cbt-subtle' }, '最近 12 条')),
          (data.notes || []).length === 0
            ? h('div', { className: 'cbt-subtle' }, '还没有笔记。')
            : h('div', { className: 'cbt-list' }, (data.notes || []).map((n) => h('div', { className: 'cbt-unit', key: n.id },
              h('div', { style: { flex: 1 } },
                h('div', { className: 'cbt-unitname' }, chapterName(n.chapterId) || '整本书'),
                n.content ? h('div', { className: 'cbt-subtle', style: { marginTop: 4, lineHeight: 1.6 } }, n.content) : null,
                (n.images || []).length
                  ? h('div', { className: 'cbt-note-images' }, n.images.map((img) => h('a', {
                    key: img.id, className: 'cbt-note-thumb', href: withToken(img.url), target: '_blank', rel: 'noreferrer',
                  }, h('img', { src: withToken(img.url), alt: '笔记截图', loading: 'lazy' }))))
                  : null,
                h('div', { className: 'cbt-unitmeta' }, h('span', null, new Date(n.createdAt).toLocaleString()))),
              h('button', { className: 'cbt-btn danger sm', onClick: () => deleteNote(n) }, '删除'))))),
        h('div', { className: 'cbt-section cbt-card' },
          h('div', { className: 'cbt-secttitle' }, '书籍管理'),
          h('p', { className: 'cbt-subtle', style: { margin: '6px 0 10px', lineHeight: 1.7 } },
            '删除会同时清理这本书的原文、分析、计划、笔记和进度。只删错导入的书时再用。'),
          h(Button, { variant: 'danger', icon: 'trash', onClick: deleteBook }, '删除这本书')))
    }

    class PanelErrorBoundary extends React.Component {
      constructor(props) {
        super(props)
        this.state = { error: null }
      }

      static getDerivedStateFromError(error) {
        return { error }
      }

      componentDidCatch(error, info) {
        try {
          console.error('[cs-book-tutor] panel render failed', error, info)
        } catch { /* console may be unavailable */ }
      }

      render() {
        if (this.state.error) {
          return h('div', { className: 'cbt-scroll' },
            h('div', { className: 'cbt-err', role: 'alert' },
              '这个面板渲染失败了：',
              h('br'),
              String(this.state.error?.message || this.state.error || '未知错误')),
            h(Button, {
              onClick: () => this.setState({ error: null }),
            }, '重试'))
        }
        return this.props.children
      }
    }

    function ReaderButton(props) {
      const compact = Boolean(props.compact)
      const [open, setOpen] = useState(false)
      const [boot, setBoot] = useState(null)
      const [data, setData] = useState(null)
      const [theme, setTheme] = useState(readTheme)
      const [selectedId, setSelectedId] = useState(null)
      const [importMode, setImportMode] = useState(false)
      const [tab, setTab] = useState('overview')
      const [busy, setBusy] = useState('')
      const [error, setError] = useState('')
      const [toast, setToast] = useState('')
      const [selectedChapter, setSelectedChapter] = useState(null)
      const toastTimer = useRef(null)
      const triggerRef = useRef(null)
      const modalRef = useRef(null)
      const loadSeq = useRef(0)
      const inputActions = props.inputActions
      const sessionId = props.sessionId
      const currentDraft = props.useInput ? props.useInput((state) => state?.draft || '') : ''

      const showToast = useCallback((text) => {
        setToast(text)
        if (toastTimer.current) clearTimeout(toastTimer.current)
        toastTimer.current = setTimeout(() => setToast(''), 5000)
      }, [])

      useEffect(() => () => { if (toastTimer.current) clearTimeout(toastTimer.current) }, [])

      useEffect(() => {
        try { localStorage.setItem(THEME_KEY, theme) } catch { /* storage may be unavailable */ }
      }, [theme])

      async function loadBook(bookId, silent) {
        if (!bookId) return
        const seq = ++loadSeq.current
        if (!silent && bookId !== selectedId) setData(null)
        if (!silent) setBusy('load')
        try {
          const next = await api(`/book?bookId=${encodeURIComponent(bookId)}`)
          if (seq !== loadSeq.current) return
          setData(next)
          setSelectedId(bookId)
          setSelectedChapter(null)
          setError('')
          return next
        } catch (err) {
          if (seq !== loadSeq.current) return
          setError(err.message || '无法读取书籍')
          setData(null)
        } finally {
          if (!silent && seq === loadSeq.current) setBusy('')
        }
      }

      async function refreshBoot(preferredId) {
        setError('')
        try {
          const next = await api('/bootstrap')
          setBoot(next)
          const stillThere = selectedId && next.books.some((b) => b.id === selectedId)
          const id = preferredId || (stillThere ? selectedId : next.books[0]?.id)
          if (id) await loadBook(id, true)
          else setData(null)
        } catch (err) {
          setError(err.message || '无法连接 CS Book Tutor 本地服务')
          setBoot(null)
        }
      }

      useEffect(() => {
        if (!open) return
        refreshBoot()
      }, [open])

      useEffect(() => {
        if (!open || !selectedId || !data) return
        if (data.book?.analysisStatus === 'complete') return
        const timer = setInterval(() => { loadBook(selectedId, true) }, 8000)
        return () => clearInterval(timer)
      }, [open, selectedId, data?.book?.analysisStatus])

      useEffect(() => {
        if (!open) return
        const keydown = (e) => { if (e.key === 'Escape') setOpen(false) }
        window.addEventListener('keydown', keydown)
        return () => window.removeEventListener('keydown', keydown)
      }, [open])

      useEffect(() => {
        if (open) {
          setTimeout(() => modalRef.current?.focus?.(), 0)
        } else {
          triggerRef.current?.focus?.()
        }
      }, [open])

      function sendPrompt(text) {
        if (!inputActions) {
          showToast('当前会话还不能发送消息')
          return
        }
        if (currentDraft && currentDraft.trim()) {
          showToast('输入框里已有草稿。请先发送或清空草稿，再从面板发起任务，避免覆盖你的内容。')
          return
        }
        inputActions.setDraft(text)
        setTimeout(() => {
          try {
            inputActions.submit()
            showToast('已发送给 AI，正在按阅读导师流程执行')
            setOpen(false)
          } catch {
            showToast('发送失败，请检查输入框后重试')
          }
        }, 80)
      }

      function analysisPrompt() {
        if (!data) return
        const book = data.book
        if (data.coverage.complete) {
          sendPrompt(`[CS Book Tutor] 《${book.title}》（bookId: ${book.id}）的 ${data.coverage.analyzedChapters}/${data.coverage.totalChapters} 章源码块已经全部读完并逐章保存分析。请现在调用 book_save_book_analysis，生成全书 thesis、structureSummary、readingAdvice、prerequisiteChains 和 practiceChapters；完成后询问我的学习背景，不要提前讲课。`)
          return
        }
        const remaining = data.coverage.pendingChapters
        sendPrompt(`[CS Book Tutor] 请作为 AI 阅读导师，分析书籍《${book.title}》（bookId: ${book.id}）。` +
          `当前还有 ${remaining} 章未分析。请先调用 book_library 确认状态，然后严格按 cs-book-tutor 技能用 book_analysis_next 分批通读剩下的真实原文，逐章用 book_save_chapter_analysis 保存分析，直到 analysisStatus=complete；` +
          '完成全书分析后，再向我询问学习背景。不要提前讲第一章，也不要声称读过没有返回给你的内容。')
      }

      function studyPrompt(mode) {
        if (!data) return
        const book = data.book
        if (mode === 'generate-plan') {
          sendPrompt(`[CS Book Tutor] 书籍《${book.title}》（bookId: ${book.id}）的全书分析已经完成。请读取我的学习背景，调用 book_plan action=generate 生成动态学习计划，展示顺序、时间分配和依据，然后等待我确认；不要自动确认或开始讲课。`)
          return
        }
        if (!data.plan || data.plan.status === 'draft') {
          setTab('plan')
          showToast('计划还没有确认，先查看计划')
          return
        }
        sendPrompt(`[CS Book Tutor] 继续学习《${book.title}》（bookId: ${book.id}）。请调用 book_start 获取当前任务和原文，按 cs-book-tutor 技能带我阅读：结合页码讲解、给例子、向我提问；只有我回答后才调用 book_assess 记录掌握度。`)
      }

      function chapterPrompt(chapter) {
        if (!data) return
        sendPrompt(`[CS Book Tutor] 我想学习《${data.book.title}》（bookId: ${data.book.id}）的第 ${chapter.ordinal} 章《${chapter.title}》（chapterId: ${chapter.id}）。请先调用 book_start 查看当前任务和前置依赖；如果当前计划还没到这里，请说明依赖关系并建议如何调整，不要跳过前置直接硬讲。`)
      }

      function openChapterById(chapterId) {
        const chapter = (data?.chapters || []).find((c) => c.id === chapterId)
        if (!chapter) {
          showToast('找不到对应章节')
          return
        }
        setSelectedChapter(chapter)
        setTab('map')
      }

      async function refreshCurrent() {
        if (!data) return
        await loadBook(data.book.id, true)
        await refreshBoot(data.book.id)
      }

      async function afterDelete() {
        setData(null)
        setSelectedChapter(null)
        setSelectedId(null)
        setImportMode(false)
        setTab('overview')
        await refreshBoot()
      }

      function chapterImprovePrompt(chapter) {
        if (!data) return
        sendPrompt(`[CS Book Tutor] 我想提升《${data.book.title}》（bookId: ${data.book.id}）第 ${chapter.ordinal} 章《${chapter.title}》（chapterId: ${chapter.id}）的掌握度，当前约 ${Math.round(chapter.mastery || 0)}%。` +
          '请先用 book_read 读取这一章的关键段落；返回的 knowledgePoints 里有知识点 id 和掌握度，优先挑 2-4 个掌握度最低的点做一次 10 分钟短复习，然后问我 2-3 个问题。' +
          '只有我回答之后，才调用 book_assess，并把这次真实考到的知识点 id 放进 pointResults 记录；不要按阅读时长提升掌握度，也不要直接标记完成。')
      }

      async function confirmPlan() {
        if (!data) return
        setBusy('confirm')
        try {
          await api('/plan/confirm', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ bookId: data.book.id }),
          })
          await loadBook(data.book.id, true)
          await refreshBoot(data.book.id)
          showToast('计划已确认，可以开始学习')
        } catch (err) {
          showToast(err.message || '确认失败')
        } finally {
          setBusy('')
        }
      }

      async function replan({ dailyMinutes, reason }) {
        if (!data) return
        setBusy('replan')
        try {
          await api('/plan/replan', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ bookId: data.book.id, dailyMinutes, reason }),
          })
          await loadBook(data.book.id, true)
          await refreshBoot(data.book.id)
          showToast('计划已重新排期，旧版本已保留')
        } catch (err) {
          showToast(err.message || '调整失败')
        } finally {
          setBusy('')
        }
      }

      async function pausePlan(paused) {
        if (!data) return
        setBusy('pause')
        try {
          await api('/plan/pause', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ bookId: data.book.id, paused }),
          })
          await loadBook(data.book.id, true)
          await refreshBoot(data.book.id)
          showToast(paused ? '计划已暂停' : '计划已继续')
        } catch (err) {
          showToast(err.message || '操作失败')
        } finally {
          setBusy('')
        }
      }

      const tabs = [
        ['overview', '总览', 'book'], ['map', '学习路径', 'map'],
        ['plan', '学习计划', 'calendar'], ['data', '学习数据', 'chart'],
        ['tools', '工具', 'search'],
      ]

      const tabsNode = h('div', { className: 'cbt-tabs' }, tabs.map(([id, label, icon]) =>
        h('button', { key: id, className: `cbt-tab ${tab === id ? 'on' : ''}`.trim(), onClick: () => setTab(id) },
          h(Icon, { name: icon, size: 13 }), h('span', { style: { marginLeft: 6 } }, label))))

      let content = null
      if (!boot) {
        content = error
          ? h('div', { className: 'cbt-empty' },
            h('div', { className: 'cbt-err', role: 'alert' }, error),
            h(Button, { onClick: () => refreshBoot(selectedId) }, '重试连接'))
          : h('div', { className: 'cbt-empty' }, h('div', { className: 'cbt-spin' }), h('p', null, '正在连接本地书库…'))
      } else if (!boot.books.length || importMode) {
        content = h(ImportPanel, {
          onImported: async (id) => { setImportMode(false); await refreshBoot(id) },
          onCancel: boot.books.length ? () => setImportMode(false) : undefined,
          busy, setBusy, showToast,
        })
      } else if (!data) {
        content = error
          ? h('div', { className: 'cbt-empty' },
            h('div', { className: 'cbt-err', role: 'alert' }, error),
            h(Button, { onClick: () => loadBook(selectedId) }, '重试加载'))
          : h('div', { className: 'cbt-empty' }, h('div', { className: 'cbt-spin' }), h('p', null, '正在读取学习空间…'))
      } else if (tab === 'overview') {
        content = h('div', { className: 'cbt-scroll' },
          h(Overview, {
            data, busy, onAnalyze: analysisPrompt,
            onStudy: () => studyPrompt('study'),
            onOpenPlan: () => setTab('plan'),
            onOpenProfile: () => setTab('plan'),
          }))
      } else if (tab === 'map') {
        content = h('div', { className: 'cbt-scroll' },
          h('div', { className: 'cbt-secthead' },
            h('div', null,
              h('div', { className: 'cbt-secttitle' }, '学习路径'),
              h('div', { className: 'cbt-subtle' }, '按计划顺序排列；点一行看章节详情，前置依赖和掌握度都在这。')),
            h(Pill, { tone: data.coverage.complete ? 'good' : 'warn' }, data.coverage.complete ? '结构完整' : '分析中')),
          h(ChapterPath, {
            chapters: data.chapters,
            plan: data.plan,
            selectedId: selectedChapter?.id,
            onSelect: (c) => setSelectedChapter(c),
            onLearn: (c) => chapterPrompt(c),
            onImprove: (c) => chapterImprovePrompt(c),
          }))
      } else if (tab === 'plan') {
        content = h('div', { className: 'cbt-scroll' },
          h(PlanView, {
            data, busy, setBusy, showToast, sessionId,
            onConfirm: confirmPlan,
            onReplan: replan,
            onPause: pausePlan,
            onProfile: async () => { await loadBook(data.book.id, true); setTab('plan') },
            onStudy: (mode) => studyPrompt(mode),
          }))
      } else if (tab === 'tools') {
        content = h('div', { className: 'cbt-scroll' },
          h(ToolsView, {
            data,
            onRefresh: refreshCurrent,
            onDeleted: afterDelete,
            onOpenChapter: openChapterById,
            showToast,
          }))
      } else {
        content = h('div', { className: 'cbt-scroll' }, h(DataView, { data, showToast }))
      }

      const modal = open ? ReactDOM.createPortal(
        h('div', { className: 'cbt-backdrop', 'data-theme': theme, onMouseDown: (e) => { if (e.target === e.currentTarget) setOpen(false) } },
          h('div', { ref: modalRef, tabIndex: -1, className: 'cbt-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'CS 阅读导师', style: { outline: 'none' } },
            h('style', null, CSS),
            h('div', { className: 'cbt-head' },
              h('div', { className: 'cbt-logo' }, h(Icon, { name: 'book', size: 18 })),
              h('div', null,
                h('div', { className: 'cbt-title' }, 'CS 阅读导师'),
                h('div', { className: 'cbt-sub' }, '先读完整本书，再为你安排学习')),
              h('div', { className: 'cbt-spacer' }),
              h('select', {
                className: 'cbt-theme-select',
                value: theme,
                title: '阅读导师主题',
                'aria-label': '阅读导师主题',
                onChange: (e) => setTheme(e.target.value),
              }, THEMES.map((item) => h('option', { key: item.id, value: item.id }, item.label))),
              h('button', { className: 'cbt-iconbtn', onClick: () => refreshBoot(), title: '刷新', 'aria-label': '刷新' }, h(Icon, { name: 'refresh', size: 16 })),
              h('span', { className: 'cbt-headsep', 'aria-hidden': true }),
              h('button', {
                className: 'cbt-btn sec sm cbt-close',
                onClick: () => setOpen(false),
                title: '关闭阅读导师',
                'aria-label': '关闭阅读导师',
              }, '关闭')),
            h('div', { className: 'cbt-body' },
              h('aside', { className: 'cbt-side' },
                h('div', { className: 'cbt-sidehead' }, h('span', null, `我的书库 · ${boot?.books.length || 0}`),
                  h('button', { className: 'cbt-iconbtn', title: '导入新书', 'aria-label': '导入新书', onClick: () => setImportMode(true) }, h(Icon, { name: 'plus', size: 14 }))),
                (boot?.books || []).map((book) => h('button', {
                  key: book.id, className: `cbt-bookcard ${book.id === selectedId ? 'on' : ''}`.trim(),
                  onClick: () => { setImportMode(false); setTab('overview'); loadBook(book.id) },
                },
                  h('div', { className: 'cbt-mini' }, (book.title || '?').slice(0, 1).toUpperCase()),
                  h('div', { style: { flex: 1, minWidth: 0 } },
                    h('div', { className: 'cbt-bookname' }, book.title),
                    h('div', { className: 'cbt-bookmeta' },
                      h('span', null, `${book.coverage.percent}% 已分析`),
                      book.planStatus ? h('span', null, planStatusLabel(book.planStatus)) : null),
                    h('div', { className: 'cbt-tinybar' }, h('i', { style: { width: `${book.progress.chapterCompletion}%` } }))))),
                h('button', { className: 'cbt-bookcard', onClick: () => setImportMode(true) },
                  h('div', { className: 'cbt-mini', style: { background: 'var(--dsw-alias-bg-layer-3,#202838)', color: 'var(--dsw-alias-label-secondary,#b6c0cf)' } }, h(Icon, { name: 'plus', size: 15 })),
                  h('div', { style: { paddingTop: 5 } }, h('div', { className: 'cbt-bookname' }, '导入新书'), h('div', { className: 'cbt-bookmeta' }, 'PDF / EPUB / MD / TXT')))),
              h('main', { className: 'cbt-main' },
                boot?.books.length && !importMode ? tabsNode : null,
                error && data ? h('div', { className: 'cbt-scroll' }, h('div', { className: 'cbt-err', role: 'alert' }, error)) : null,
                h(PanelErrorBoundary, { key: tab }, content),
                toast ? h('div', { className: 'cbt-toast', role: 'status', 'aria-live': 'polite' }, toast) : null)))),
        document.body) : null

      return h(React.Fragment, null,
        h('button', {
          ref: triggerRef,
          type: 'button',
          className: 'cbt-btn',
          title: '打开 CS 阅读导师',
          style: compact
            ? { borderRadius: 8, padding: '4px 7px', fontSize: 11 }
            : { borderRadius: 999, padding: '6px 11px', fontSize: 11.5 },
          onClick: () => setOpen(true),
        }, h(Icon, { name: 'book', size: 13 }), compact ? null : '阅读导师'),
        modal)
    }

    function HeroReaderButton(props) {
      return h(ReaderButton, { ...props, compact: true })
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock',
          id: 'cs-book-tutor',
          order: 30,
        }, ReaderButton))
        // The composer dock is only rendered once the session has a live
        // composer input. The blank-session Hero options row is the fallback so
        // the plugin is still reachable from a fresh conversation.
        ctx.slots.inject('conversation.hero.options', () => ctx.slots.register({
          name: 'conversation.hero.options',
          id: 'cs-book-tutor-hero',
          order: 30,
        }, HeroReaderButton))
      },
    }
  },
})