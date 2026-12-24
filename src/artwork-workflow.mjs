import {createCanvas} from '/game-canvas.mjs';
import {createWorkspaceStorage} from '/game-storage.mjs';
import {modulesFor,newArtworkProject,newArtworkNode,termSnapshot,moduleText,styleKey,
  missingModules,connectionError,styleEditError,composeArtwork,fieldText,polarityField,copyReady} from '/artwork-model.mjs';

const $ = id => document.getElementById(id);
const el = (tag,cls = '',text = '') => {
  const item = document.createElement(tag);
  if (cls) item.className = cls;
  if (text) item.textContent = text;
  return item;
};
function button(text,cls,click) {
  const item = el('button',cls,text);
  item.type = 'button';
  item.addEventListener('click',click);
  return item;
}
const workspaceId = new URLSearchParams(location.search).get('workspace') || 'main';
const safeWorkspace = /^[A-Za-z0-9_-]{1,80}$/.test(workspaceId) ? workspaceId : 'main';
let spec, terms = [], state, loadPromise, loaded = false;
let project = newArtworkProject();
let creatingNode = false;
let editingTerm = null, deletingTerm = null, polarity = 'positive';
let draft = null, original = null, activeIndex = 0, language = 'zh';
let previewRefs, paneRefs, termPage = 0, query = '', menuPoint = null;
const termsPerPage = 10;
const editor = $('artworkEditor');
const menu = $('artworkMenu');
const viewport = $('artworkViewport');
const disk = createWorkspaceStorage(safeWorkspace,(message,failed,conflict) => {
  $('artworkStorage').textContent = message;
  $('artworkListStorage').textContent = message;
  $('artworkRetry').hidden = !failed || conflict;
  $('artworkReload').hidden = !failed;
},'artwork');

async function request(url,options) {
  const response = await fetch(url,options);
  const body = await response.json();
  if (!response.ok) throw Error(body.error || '请求失败，请重试。');
  return body;
}

function save() {
  if (!loaded) return;
  state.project = project;
  disk.stage(state);
}
function boardStatus(message = '') { $('artworkStatus').textContent = message; }
function editorStatus(message = '') { $('artworkEditorStatus').textContent = message; }
function find(id) { return project.nodes.find(node => node.id === id); }
function getModule() { return modulesFor(spec,draft.type)[activeIndex]; }
function moduleValue() {
  const key = getModule().key;
  const field = draft.fields[key];
  if ((key === 'negative') === (polarity === 'negative')) return field;
  return field.opposite ||= {zh:'',en:'',terms:[]};
}
function resetPolarity() { polarity = getModule().key === 'negative' ? 'negative' : 'positive'; }
function renderGlobalStyle() {
  const select = $('artworkGlobalStyle');
  const styles = terms.filter(term => term.module === 'style');
  const current = project.globalStyle;
  select.replaceChildren(new Option('未设置（节点自行选择）',''),...styles.map(term => new Option(term.zh,String(term.id))));
  if (current && !styles.some(term => term.id === current.id)) select.append(new Option(current.zh+'（历史词条）',String(current.id)));
  select.value = current ? String(current.id) : '';
}
$('artworkGlobalStyle').addEventListener('change',event => {
  if (!loaded) return;
  const selected = terms.find(term => String(term.id) === event.target.value);
  project.globalStyle = selected ? termSnapshot(selected) : null;
  save();
});

const canvas = createCanvas(viewport,$('artworkWorld'),$('artworkLines'),$('artworkZoom'),
  () => project,save,connectNodes,() => project.edges.map(edge => ({...edge,confirmed:true})));

function connectNodes(from,targetId) {
  if (!loaded) return;
  const target = find(targetId);
  const validation = connectionError(project,from,target);
  if (validation) { boardStatus(validation); return false; }
  project.edges.push({from:from.id,to:target.id});
  save();
  canvas.draw();
  boardStatus('已连接 '+from.name+' → '+target.name);
  return true;
}

function renderProjectList() {
  $('artworkProjectTitle').textContent = project.name;
  renderGlobalStyle();
  const entries = [{id:state.activeId,project},...state.history];
  $('artworkProject').replaceChildren(...entries.map(entry => {
    const card = button('','artwork-project-entry',() => {
      if (entry.id !== state.activeId) chooseProject(entry.id);
      location.hash = 'artworkPage';
    });
    const title = el('strong','',entry.project.name);
    const meta = el('span','muted',entry.project.nodes.length+' 个节点 · '+(entry.project.globalStyle?.zh || '未设置全局画风'));
    card.append(title,meta);
    if (entry.id === state.activeId) card.append(el('span','artwork-current-project','当前工作流'));
    return card;
  }));
}

function renderBoard() {
  if (!loaded) return;
  $('artworkEmpty').hidden = project.nodes.length !== 0;
  $('artworkWorld').replaceChildren(...project.nodes.map(node => {
    const type = spec.types[node.type];
    const card = el('div','game-node artwork-node');
    card.dataset.node = node.id;
    card.style.setProperty('--stage',type.color);
    card.style.setProperty('--art-tint',type.tint);
    canvas.setPosition(card,node);
    const open = button('','game-node-open',() => openEditor(node));
    const missing = missingModules(spec,node);
    const style = moduleText(node,'style','zh');
    const progress = el('small','',missing.length ? '待填写 '+missing.map(module => module.label).join('、') : '规范已填写');
    open.append(el('small','game-stage',type.label),el('strong','',node.name),el('small','',style || '尚未选择画风'),progress);
    open.title = [node.name,style,progress.textContent].filter(Boolean).join('\n');
    const handle = el('span','game-handle','●');
    handle.title = '拖到其他画风一致的节点建立连线';
    card.append(open,handle);
    return card;
  }));
  if (!viewport.clientWidth) return;
  canvas.restore();
}
function chooseProject(id) {
  const entry = state.history.find(item => item.id === id);
  if (!entry) return;
  state.history = state.history.filter(item => item.id !== id);
  state.history.unshift({id:state.activeId,project,updated:Date.now(),favorite:false});
  state.activeId = entry.id;
  project = entry.project;
  boardStatus();
  renderProjectList();
  renderBoard();
  save();
}
async function initialize() {
  if (loaded) return;
  try {
    const [settings,vocabulary] = await Promise.all([
      request('/artwork-spec.json'),request('/api/artwork/terms'),
    ]);
    spec = settings; terms = vocabulary;
    const fallback = {project,history:[],activeId:crypto.randomUUID(),active:true};
    const result = await disk.open(fallback);
    state = result.state;
    project = state.project;
    if (!Array.isArray(project.edges)) project.edges = [];
    loaded = true;
    $('artworkCreateButtons').replaceChildren(...Object.entries(spec.types).map(([type,definition]) => {
      const item = button('＋ '+definition.label,'btn artwork-type-button',() => addNode(type));
      item.style.setProperty('--art-tint',definition.tint);
      item.style.setProperty('--art-border',definition.color+'55');
      return item;
    }));
    renderProjectList();
    renderBoard();
  } catch(error) {
    $('artworkStorage').textContent = '原画工作区读取失败：'+error.message;
    $('artworkListStorage').textContent = $('artworkStorage').textContent;
    $('artworkReload').hidden = false;
  }
}
function enterRoute() {
  if (!['#artworkPage','#artworkList'].includes(location.hash)) { menu.hidden = true; return; }
  if (!loaded) loadPromise ||= initialize();
  else if (location.hash === '#artworkPage') requestAnimationFrame(renderBoard);
  else renderProjectList();
}
window.addEventListener('hashchange',enterRoute);
enterRoute();

let projectAction = 'rename';
function showProjectForm(action) {
  if (!loaded) return;
  projectAction = action;
  $('artworkProjectDialogTitle').textContent = action === 'new' ? '新建工作流' : '重命名工作流';
  $('artworkProjectName').value = action === 'new' ? '新的原画工作流' : project.name;
  $('artworkProjectDialog').showModal();
  $('artworkProjectName').select();
}
$('artworkSwitchProject').addEventListener('click',() => {if (loaded) location.hash = 'artworkList';});
$('artworkListNew').addEventListener('click',() => showProjectForm('new'));
$('artworkNewProject').addEventListener('click',() => showProjectForm('new'));
$('artworkRenameProject').addEventListener('click',() => showProjectForm('rename'));
$('artworkProjectCancel').addEventListener('click',() => $('artworkProjectDialog').close());
$('artworkProjectForm').addEventListener('submit',event => {
  event.preventDefault();
  const name = $('artworkProjectName').value.trim();
  if (!name) return;
  if (projectAction === 'new') {
    state.history.unshift({id:state.activeId,project,updated:Date.now(),favorite:false});
    project = {...newArtworkProject(),name};
    state.activeId = crypto.randomUUID();
    renderBoard();
  } else project.name = name;
  renderProjectList();
  save();
  $('artworkProjectDialog').close();
  if (projectAction === 'new') location.hash = 'artworkPage';
});
$('artworkExport').addEventListener('click',() => {
  if (!loaded) return;
  const url = URL.createObjectURL(new Blob([JSON.stringify({...state,project},null,2)],{type:'application/json'}));
  const link = el('a'); link.href = url; link.download = '原画工作区.json'; link.click();
  setTimeout(() => URL.revokeObjectURL(url),1000);
});
$('artworkRetry').addEventListener('click',() => disk.retry().catch(error => boardStatus(error.message)));
$('artworkReload').addEventListener('click',() => {
  if (confirm('重新加载本机版本？如有未同步的修改，可先导出 JSON。')) disk.remote().then(() => location.reload()).catch(error => boardStatus(error.message));
});
$('artworkZoomOut').addEventListener('click',() => canvas.zoom(1/1.2));
$('artworkZoomIn').addEventListener('click',() => canvas.zoom(1.2));
$('artworkFit').addEventListener('click',() => canvas.fit());

function addNode(type,point) {
  if (!loaded) return;
  if (project.nodes.length >= 120) { boardStatus('一个工作流最多可创建 120 个节点。'); return; }
  const name = spec.types[type].label+' '+(project.nodes.filter(node => node.type === type).length+1);
  const position = canvas.atPoint(point || {x:34,y:34});
  if (!point) {
    const origin = {...position};
    const right = canvas.atPoint({x:viewport.clientWidth-34,y:34}).x;
    const columns = Math.max(1,Math.floor((right-origin.x)/230));
    let index = 0;
    while (project.nodes.some(node => Math.abs(node.position.x-position.x)<190 && Math.abs(node.position.y-position.y)<90)) {
      index++;
      position.x = origin.x+(index%columns)*230;
      position.y = origin.y+Math.floor(index/columns)*130;
    }
  }
  const node = newArtworkNode(spec,terms,type,name,crypto.randomUUID(),position,project.globalStyle);
  project.nodes.push(node);
  save();
  renderBoard();
  openEditor(node,true);
}

function deleteNode(node) {
  if (!confirm('删除「'+node.name+'」及其全部连线？')) return;
  project.nodes = project.nodes.filter(item => item.id !== node.id);
  project.edges = project.edges.filter(edge => edge.from !== node.id && edge.to !== node.id);
  save();
  if (editor.open) editor.close();
  renderBoard();
}
viewport.addEventListener('contextmenu',event => {
  event.preventDefault();
  if (!loaded) return;
  const node = find(event.target.closest('.game-node')?.dataset.node);
  const rect = viewport.getBoundingClientRect();
  menuPoint = {x:event.clientX-rect.left,y:event.clientY-rect.top};
  const entries = Object.entries(spec.types).map(([type,definition]) => button('创建'+definition.label,'',() => {
    menu.hidden = true; addNode(type,menuPoint);
  }));
  if (node) entries.push(button('编辑节点','',() => {menu.hidden = true;openEditor(node);}),
    button('管理连线','',() => {menu.hidden = true;openLinks(node);}),
    button('删除节点','',() => {menu.hidden = true;deleteNode(node);}));
  menu.replaceChildren(...entries);
  menu.hidden = false;
  menu.style.left = Math.max(4,Math.min(event.clientX,innerWidth-menu.offsetWidth-4))+'px';
  menu.style.top = Math.max(4,Math.min(event.clientY,innerHeight-menu.offsetHeight-4))+'px';
});
document.addEventListener('pointerdown',event => { if (!menu.contains(event.target)) menu.hidden = true; });
document.addEventListener('keydown',event => {if (event.key === 'Escape') menu.hidden = true;});

function openEditor(node,isNew = false) {
  creatingNode = isNew; language = 'zh';
  original = node;
  draft = structuredClone(node);
  activeIndex = 0; query = ''; termPage = 0; resetPolarity();
  const definition = spec.types[node.type];
  $('artworkEditorTitle').textContent = definition.label;
  $('artworkTypeDot').style.setProperty('--stage',definition.color);
  $('artworkNodeName').value = draft.name;
  editorStatus();
  renderFixedPreview();
  renderModule();
  editor.showModal();
}
function hasDraftChanges() { return draft && JSON.stringify(draft) !== JSON.stringify(original); }
function closeEditor() {
  if (creatingNode && draft.name === original.name && Object.entries(draft.fields).every(([key,value]) => {
    const hasContent = field => field && (field.zh.trim() || field.en.trim() || field.terms.length);
    return (key === 'style' && project.globalStyle && styleKey(draft) === styleKey(original) || !hasContent(value)) && !hasContent(value.opposite);
  })) {
    project.nodes = project.nodes.filter(node => node.id !== original.id);
    project.edges = project.edges.filter(edge => edge.from !== original.id && edge.to !== original.id);
    save(); editor.close(); renderBoard(); return;
  }
  if (!hasDraftChanges() || confirm('当前节点有未保存的修改，关闭并放弃这些修改？')) editor.close();
}
$('artworkClose').addEventListener('click',closeEditor);
editor.addEventListener('cancel',event => {event.preventDefault();closeEditor();});
editor.addEventListener('close',() => {draft = original = null;});
$('artworkNodeName').addEventListener('input',event => {if (draft) draft.name = event.target.value;});
$('artworkPrev').addEventListener('click',() => switchModule(activeIndex-1));
$('artworkNext').addEventListener('click',() => switchModule(activeIndex+1));
$('artworkSave').addEventListener('click',() => {
  draft.name = draft.name.trim();
  if (!draft.name) {editorStatus('请填写节点名称。');return;}
  const missing = missingModules(spec,draft);
  if (missing.length) {
    const modules = modulesFor(spec,draft.type);
    switchModule(modules.findIndex(module => module.key === missing[0].key));
    editorStatus('必填模块需要完整的中英文：'+missing.map(module => module.label).join('、'));
    return;
  }
  const error = styleEditError(project,draft);
  if (error) {editorStatus(error);return;}
  const name = draft.name;
  Object.assign(original,structuredClone({...draft,position:original.position}));
  save();
  editor.close();
  renderBoard();
  boardStatus('已保存节点 '+name);
});
$('artworkRemove').addEventListener('click',() => deleteNode(original));
$('artworkLinks').addEventListener('click',() => openLinks(original));

function switchModule(index) {
  const modules = modulesFor(spec,draft.type);
  if (index < 0 || index >= modules.length || index === activeIndex) return;
  const direction = index > activeIndex ? 1 : -1;
  activeIndex = index; resetPolarity(); query = '';termPage = 0;
  renderModule(direction);
  editorStatus();
}
let swipeStart = null;
$('artworkModules').addEventListener('touchstart',event => {swipeStart = event.changedTouches[0].clientX;},{passive:true});
$('artworkModules').addEventListener('touchend',event => {
  if (swipeStart === null) return;
  const delta = event.changedTouches[0].clientX-swipeStart;
  swipeStart = null;
  if (Math.abs(delta)>50) switchModule(activeIndex+(delta<0?1:-1));
},{passive:true});
$('artworkModules').addEventListener('keydown',event => {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  switchModule(activeIndex+(event.key === 'ArrowRight'?1:-1));
  $('artworkModules').children[activeIndex]?.focus();
});
function renderModuleNav() {
  const modules = modulesFor(spec,draft.type);
  $('artworkModules').replaceChildren(...modules.map((module,index) => {
    const nav = button(module.label,'artwork-module-btn',() => switchModule(index));
    if (index === activeIndex) nav.setAttribute('aria-current','step');
    const complete = ['positive','negative'].some(kind => ['zh','en'].every(lang => fieldText(polarityField(draft,module.key,kind),lang)));
    if (complete) nav.append(el('span','art-complete','✓'));
    else if (module.required) nav.append(el('span','art-required','*'));
    return nav;
  }));
  $('artworkPrev').disabled = activeIndex === 0;
  $('artworkNext').disabled = activeIndex === modules.length-1;
}

function renderModule(direction = 0) {
  renderModuleNav();
  const module = getModule();
  const pane = el('div','artwork-module-pane');
  const heading = el('div','artwork-module-heading');
  heading.append(el('h3','',module.label+(module.required?' *':'')),el('p','',module.hint));
  const grid = el('div','artwork-editor-grid');
  const inputPanel = el('section','artwork-panel');
  const polaritySwitch = title => {
    const head = el('div','artwork-terms-head');
    head.append(el('h3','',title));
    const controls = el('div','mode-switch artwork-polarity');
    for (const [kind,label] of [['positive','正向'],['negative','负向']]) {
      const control = button(label,'',() => {polarity = kind;renderModule();});
      control.setAttribute('aria-pressed',String(polarity === kind));
      controls.append(control);
    }
    head.append(controls);
    return head;
  };
  inputPanel.append(polaritySwitch('原始输入'));
  const inputs = {};
  for (const [key,label] of [['zh','中文描述'],['en','对应英文']]) {
    const field = el('label','artwork-field',label);
    const input = el('textarea','artwork-input');
    input.maxLength = 2000;
    input.placeholder = key === 'zh' ? '输入自定义中文描述' : '输入对应英文描述';
    input.value = moduleValue()[key];
    field.append(input);inputPanel.append(field);
    inputs[key] = input;
    input.addEventListener('input',() => {
      const value = moduleValue();
      value[key] = input.value;
      if (module.key === 'style' && polarity === 'positive' && input.value.trim() && value.terms.length) {value.terms = [];renderTerms();}
      refreshPreview();
    });
  }
  const inputActions = el('div','cluster');
  inputActions.append(button('加入可选词库','btn',() => openTermForm()),button('清空输入','btn quiet',() => {
    moduleValue().zh = moduleValue().en = '';
    inputs.zh.value = inputs.en.value = '';
    refreshPreview();
  }));
  const modulePreview = el('pre','artwork-module-preview');
  inputPanel.append(inputActions,el('h3','','当前模块预览'),modulePreview);
  const vocabulary = el('section','artwork-panel');
  const termsHead = el('div','artwork-terms-head');
  termsHead.append(polaritySwitch('可选词汇'));
  const search = el('input','artwork-search');search.type = 'search';search.placeholder = '搜索中文 / 英文';search.value = query;
  search.setAttribute('aria-label','搜索当前模块词库');
  search.addEventListener('input',() => {query = search.value;termPage = 0;renderTerms();});
  const list = el('div','artwork-terms-list');
  const controls = el('div','artwork-terms-controls');
  const previous = button('‹ 上一页','btn',() => {termPage--;renderTerms();});
  const count = el('span','muted');
  const next = button('下一页 ›','btn',() => {termPage++;renderTerms();});
  controls.append(previous,count,next);
  vocabulary.append(termsHead,search,list,controls);
  grid.append(inputPanel,vocabulary);
  pane.append(heading,grid);
  $('artworkModulePane').replaceChildren(pane);
  paneRefs = {inputs,modulePreview,list,previous,next,count};
  renderTerms();
  refreshPreview();
  if (direction && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    pane.animate([{transform:'translateX('+(direction*100)+'%)',opacity:.35},{transform:'translateX(0)',opacity:1}],
      {duration:230,easing:'cubic-bezier(.2,.7,.2,1)'});
  }
}
function renderFixedPreview() {
  const preview = el('section','artwork-panel artwork-preview');
  const previewHead = el('div','artwork-terms-head');previewHead.append(el('h3','','完整 Prompt 预览'));
  const languages = el('div','mode-switch');
  const languageButtons = {};
  for (const [key,label] of [['zh','中文'],['en','English']]) {
    const control = button(label,'',() => {language = key;refreshPreview();});
    languageButtons[key] = control;languages.append(control);
  }
  previewHead.append(languages);
  const output = el('textarea','artwork-prompt-preview');output.readOnly = true;output.setAttribute('aria-label','完整提示词预览');
  const previewActions = el('div','artwork-preview-actions');
  const copy = button('复制完整 Prompt','btn primary',() => copyPrompt('combined'));
  const copyPositive = button('复制正向','btn',() => copyPrompt('positive'));
  const copyNegative = button('复制负向','btn',() => copyPrompt('negative'));
  previewActions.append(copy,copyPositive,copyNegative);
  preview.append(previewHead,output,previewActions);
  $('artworkPreviewHost').replaceChildren(preview);
  previewRefs = {languageButtons,output,copy,copyPositive,copyNegative};
}
function refreshPreview() {
  if (!draft || !paneRefs) return;
  const {modulePreview} = paneRefs;
  const {languageButtons,output,copy,copyPositive,copyNegative} = previewRefs;
  modulePreview.textContent = fieldText(moduleValue(),language) || '尚未填写';
  modulePreview.title = modulePreview.textContent;
  const result = composeArtwork(spec,draft,language);
  if (output.value !== result.classified) output.value = result.classified;
  for (const key of Object.keys(languageButtons)) languageButtons[key].setAttribute('aria-pressed',String(key === language));
  const valid = copyReady(spec,draft) && !styleEditError(project,draft);
  copy.disabled = !valid || !result.combined;
  copyPositive.disabled = !valid || !result.positive;
  copyNegative.disabled = !valid || !result.negative;
  renderModuleNav();
}
async function copyPrompt(part) {
  if (!copyReady(spec,draft) || styleEditError(project,draft)) {editorStatus('请先填写完整的画风和主体，并确保画风一致。');return;}
  try {
    await navigator.clipboard.writeText(composeArtwork(spec,draft,language)[part]);
    editorStatus('提示词已复制。');
  } catch {editorStatus('复制失败，可直接选中预览文本复制。');}
}
function renderTerms() {
  const module = getModule();
  const value = moduleValue();
  const search = query.trim().toLowerCase();
  const available = [...terms,...value.terms.filter(term => !terms.some(item => item.id === term.id)).map(term => ({...term,module:module.scope,deleted:true}))];
  const matches = available.filter(term => term.module === module.scope && (!search ||
    (term.zh+' '+term.en).toLowerCase().includes(search)));
  const pages = Math.max(1,Math.ceil(matches.length/termsPerPage));
  termPage = Math.min(Math.max(termPage,0),pages-1);
  const rows = matches.slice(termPage*termsPerPage,(termPage+1)*termsPerPage).map(term => {
    const snapshot = value.terms.find(item => item.id === term.id);
    const selected = !!snapshot;
    const changed = selected && (snapshot.zh !== term.zh || snapshot.en !== term.en);
    const row = el('div','artwork-term-row');
    const choose = button('','artwork-term-select',() => {
      if (selected) value.terms = value.terms.filter(item => item.id !== term.id);
      else {
        if (module.single) value.terms = [];
        if (module.key === 'style') {
          value.zh = value.en = '';
          paneRefs.inputs.zh.value = paneRefs.inputs.en.value = '';
        }
        value.terms.push(termSnapshot(term));
      }
      renderTerms();refreshPreview();
    });
    choose.setAttribute('aria-pressed',String(selected));
    choose.title = term.zh+'\n'+term.en+(changed?'\n已选词条保存的是旧版，重新选取可用新版。':'');
    choose.append(el('strong','',(selected?'✓ ':'')+term.zh+(term.deleted?'（已删除）':changed?'（已更新）':'')) );
    if (!term.deleted) choose.addEventListener('contextmenu',event => showTermMenu(event,term));
    row.append(choose);
    return row;
  });
  if (!rows.length) rows.push(el('p','muted','没有匹配词汇，可从原始输入加入词库。'));
  paneRefs.list.replaceChildren(...rows);
  paneRefs.previous.disabled = termPage === 0;
  paneRefs.next.disabled = termPage >= pages-1;
  paneRefs.count.textContent = (termPage+1)+' / '+pages+' · '+matches.length+' 词';
}

function showTermMenu(event,term) {
  event.preventDefault();
  const popup = $('artworkTermMenu');
  popup.replaceChildren(
    button('编辑词汇','',() => {popup.hidden = true;openTermForm(term);}),
    button('删除词汇','',() => {popup.hidden = true;deletingTerm = term;$('artworkTermDeleteText').textContent = '确认从词库删除「'+term.zh+'」？已保存节点中的文本将保留。';$('artworkTermDeleteDialog').showModal();}));
  popup.hidden = false;
  popup.style.left = Math.max(4,Math.min(event.clientX,innerWidth-popup.offsetWidth-4))+'px';
  popup.style.top = Math.max(4,Math.min(event.clientY,innerHeight-popup.offsetHeight-4))+'px';
}
document.addEventListener('pointerdown',event => {const popup = $('artworkTermMenu');if (!popup.contains(event.target)) popup.hidden = true;});
document.addEventListener('keydown',event => {if(event.key === 'Escape') $('artworkTermMenu').hidden = true;});
$('artworkTermDeleteCancel').addEventListener('click',() => $('artworkTermDeleteDialog').close());
$('artworkTermDeleteConfirm').addEventListener('click',async () => {
  const term = deletingTerm;
  const control = $('artworkTermDeleteConfirm');
  control.disabled = true;
  try {
    await request('/api/artwork/terms/'+term.id,{method:'DELETE'});
    terms = terms.filter(item => item.id !== term.id);
    renderGlobalStyle();
    renderTerms();refreshPreview();
    $('artworkTermDeleteDialog').close();
    editorStatus('词汇已删除。');
  } catch(error) {$('artworkTermDeleteText').textContent = error.message;}
  finally {control.disabled = false;}
});
function openTermForm(term = null) {
  editingTerm = term;
  $('artworkTermTitle').textContent = term ? '编辑词汇' : '加入可选词库';
  $('artworkTermMeta').textContent = term ? '#'+term.id+' · '+getModule().label : getModule().label;
  $('artworkTermZh').value = term?.zh ?? moduleValue().zh;
  $('artworkTermEn').value = term?.en ?? moduleValue().en;
  $('artworkTermStatus').textContent = '';
  $('artworkTermDialog').showModal();
}
$('artworkTermCancel').addEventListener('click',() => $('artworkTermDialog').close());
$('artworkTermForm').addEventListener('submit',async event => {
  event.preventDefault();
  const submit = $('artworkTermSubmit');
  submit.disabled = true;
  try {

    const module = getModule();
    const current = editingTerm;
    const term = await request('/api/artwork/terms'+(current?'/'+current.id:''),{
      method:current?'PUT':'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({module:module.scope,zh:$('artworkTermZh').value,en:$('artworkTermEn').value}),
    });
    const index = terms.findIndex(item => item.id === term.id);
    if (index === -1) terms.push(term);else terms[index] = term;
    renderGlobalStyle();
    if (!current) {
      const value = moduleValue();
      if (module.single) value.terms = [];
      if (!value.terms.some(item => item.id === term.id)) value.terms.push(termSnapshot(term));
      if (module.key === 'style' || value.zh.trim() === term.zh && value.en.trim() === term.en) {
        value.zh = value.en = '';
        paneRefs.inputs.zh.value = paneRefs.inputs.en.value = '';
      }
      query = '';termPage = Math.floor(terms.filter(item => item.module === module.scope).findIndex(item => item.id === term.id)/termsPerPage);
      renderModule();
    } else {renderTerms();refreshPreview();}
    $('artworkTermDialog').close();
    editorStatus(current?'词汇已更新。':'已加入数据库词库并选中。');
  } catch(error) {$('artworkTermStatus').textContent = error.message;}
  finally {submit.disabled = false;}
});

let linkNode = null;
function openLinks(node) {
  linkNode = node;
  $('artworkLinkTitle').textContent = node.name+' · 连线';
  $('artworkLinkStatus').textContent = '';
  renderLinks();
  $('artworkLinkDialog').showModal();
}
function renderLinks() {
  const edges = project.edges.filter(edge => edge.from === linkNode.id || edge.to === linkNode.id);
  const rows = edges.map(edge => {
    const incoming = edge.to === linkNode.id;
    const other = find(incoming?edge.from:edge.to);
    const row = el('div','artwork-link-row');
    row.append(el('span','',(incoming?'← ':'→ ')+other.name),button('断开','btn',() => {
      project.edges = project.edges.filter(item => item !== edge);
      save();canvas.draw();renderLinks();if(draft)refreshPreview();
    }));
    return row;
  });
  $('artworkLinkList').replaceChildren(...(rows.length?rows:[el('p','muted','暂无连线。')]));
  const targets = project.nodes.filter(node => !connectionError(project,linkNode,node) &&
    (!draft || styleKey(draft) === styleKey(node)));
  $('artworkLinkTarget').replaceChildren(...(targets.length ? targets.map(node => new Option(node.name,node.id)) : [new Option('暂无同画风可连接节点','')]));
  $('artworkLinkTarget').disabled = !targets.length;
  $('artworkLinkAdd').disabled = !targets.length;
}
$('artworkLinkClose').addEventListener('click',() => $('artworkLinkDialog').close());
$('artworkLinkAdd').addEventListener('click',() => {
  const target = find($('artworkLinkTarget').value);
  const error = connectionError(project,linkNode,target);
  if (error) {$('artworkLinkStatus').textContent = error;return;}
  if (draft) {
    const other = draft.id === linkNode.id ? target : linkNode;
    if (!styleKey(draft) || styleKey(draft)!==styleKey(other)) {
      $('artworkLinkStatus').textContent = '当前编辑中的画风尚未保存或与目标不同，请先保存节点。';return;
    }
  }
  connectNodes(linkNode,target.id);
  $('artworkLinkStatus').textContent = '连线已建立。';
  renderLinks();
  if (draft) refreshPreview();
});

