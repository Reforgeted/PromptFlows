// 游戏素材页面的编排层，连接领域模型、画布、编辑浮窗与本机存储。
import {
  stages,assetFields,types,directions,newProject,labelFor,candidate,connectionError,connect,
  upstream,draftKey,compose,liveInput,publish,starterRoute,templates,validateProject,
  resolvedAssets,resolvedGeneral,inheritanceIssues,nodeVersions,restoreNodeVersion,diffLines,
} from '/game-model.mjs';
import {projectSpecFields,specFieldsFor,resolvedSpecs,validateSpecs,productionStates,artifactKinds,checklistFor,
  productionLabel,productionErrors} from '/game-spec.mjs';
import {createWorkspaceStorage} from '/game-storage.mjs';
import {createCanvas} from '/game-canvas.mjs';

const { $, catalog, allTermRows, chooseTerm, singleChoiceGroups, singleChoiceDimensions,
  makeButton, optionsFor } = window.promptFlowsGame;
const labels = Object.fromEntries(Object.entries(catalog).map(([key,[label]]) => [key,label]));
const key = 'promptflows.game.workflows.v1';
const makeId = () => crypto.randomUUID();
let project = newProject();
let history = [];
let activeId = null;
let active = false;
let loadError = '';
let editing = null;
let general = 'subject';
let selectedDirection = '';
let pendingSwitch = null;
let afterSave = null;
const find = id => project.nodes.find(node => node.id === id);
const hasWork = value => value.nodes.length > 0 || value.name !== newProject().name ||
  Object.values(value.asset).some(text => text.trim()) ||
  Object.values(value.spec || {}).some(text => text.trim()) || !!value.assetLocks?.length;
function contentKey({view,...content}) { return JSON.stringify(content); }

try {
  const data = JSON.parse(localStorage.getItem(key));
  if (data) {
    project = validateProject(data.project);
    history = data.history.map(entry => ({id:entry.id,updated:entry.updated,favorite:!!entry.favorite,project:validateProject(entry.project)}));
    activeId = data.activeId;
    active = data.active;
  } else {
    const old = localStorage.getItem('promptflows.game.character.v1');
    if (old) project = validateProject(JSON.parse(old));
    active = hasWork(project);
  }
} catch {
  loadError = '已保存的工作流无法读取。你可以导入一份有效备份。';
}
function validateWorkspace(value) {
  if (!value || typeof value !== 'object' || !Array.isArray(value.history) ||
      typeof value.active !== 'boolean' || (value.activeId !== null && typeof value.activeId !== 'string')) {
    throw Error('工作区备份格式无效。');
  }
  const ids = new Set();
  const entries = value.history.map(entry => {
    if (!entry || typeof entry.id !== 'string' || ids.has(entry.id) || !Number.isFinite(entry.updated)) throw Error('历史工作流格式无效。');
    ids.add(entry.id);
    return {...entry,project:validateProject(entry.project),favorite:!!entry.favorite};
  });
  return {...value,project:validateProject(value.project),history:entries};
}
// 首次迁移保留原浏览器数据。已有本机数据时，用户可将旧工作流合并归档。
const legacyState = {project:structuredClone(project),history:structuredClone(history),activeId,active};
const requestedWorkspace = new URLSearchParams(location.search).get('workspace') || 'main';
const workspaceId = /^[A-Za-z0-9_-]{1,80}$/.test(requestedWorkspace) ? requestedWorkspace : 'main';
$('gameStoragePanel').hidden = !['#gamePage','#game2d','#gameEdit'].includes(location.hash);
const disk = createWorkspaceStorage(workspaceId,(message,failed,conflict) => {
  $('gameStorageStatus').textContent = message;
  $('gameStorageRetry').hidden = !failed || conflict;
  $('gameStorageReload').hidden = !failed;
});
let persistenceAllowed = true;
try {
  const loaded = await disk.open(legacyState);
  const state = validateWorkspace(loaded.state);
  ({project,history,activeId,active} = state);
  const migrationDone = localStorage.getItem('promptflows.migrated.' + workspaceId);
  if (loaded.remoteExists && !migrationDone && (hasWork(legacyState.project) || legacyState.history.length)) {
    $('gameMigrate').hidden = false;
  } else if (!loaded.remoteExists) {
    localStorage.setItem('promptflows.migrated.' + workspaceId,'yes');
  }
} catch(error) {
  persistenceAllowed = false;
  $('gameStorageStatus').textContent = '本机数据读取失败：' + error.message;
  $('gameStorageReload').hidden = false;
}

function isDirty() {
  const previous = history.find(entry => entry.id === activeId);
  return previous ? contentKey(project) !== contentKey(previous.project) : hasWork(project);
}
// 只提交存储队列，真正写入结果通过顶部状态展示。命名保存额外等待 flush。
function writeWorkspace(value,entries,id,isActive,status) {
  if (!persistenceAllowed) {
    status.textContent = '本机数据尚未成功加载，请先导出本页内容，再加载本机版本。';
    return false;
  }
  return disk.stage({project:value,history:entries,activeId:id,active:isActive});
}
function save(status = $('gameStatus')) {
  active ||= hasWork(project);
  renderHistory();
  return writeWorkspace(project,history,activeId,active,status);
}
function enterEditor() {
  location.hash = 'gameEdit';
}
function switchProject(next,id = null) {
  project = next;
  activeId = id;
  active = true;
  $('gameStatus').textContent = '';
  renderProjectFields();
  renderBoard();
  save();
  enterEditor();
}
function openSaved(entry) {
  if (active && activeId === entry.id && !isDirty()) enterEditor();
  else requestSwitch(() => switchProject(structuredClone(entry.project),entry.id));
}

const examples = [
  {template:'standard',name:'海岸巡夜人',prompts:[
    '角色概念：16-bit 像素画，海蓝短披风、铜制提灯，全身中性站姿。',
    '待机动作：固定相机，轻微呼吸，提灯缓慢起伏，首尾姿态一致。',
    '精灵图交付：统一画格与主体位置，保留透明通道。',
  ]},
  {template:'sheet',name:'森林药师 · 精灵图',prompts:[
    '角色概念：橄榄绿斗篷、皮质药包和木杖，清晰轮廓。',
    '精灵图：八个朝向各一行，动作帧从左至右，像素边缘锐利。',
  ]},
];
function renderGallery() {
  const favorites = history.filter(entry => entry.favorite).map(entry => ({
    entry,name:entry.project.name,image:entry.project.nodes.find(node => node.image)?.image,
    prompts:entry.project.nodes.filter(node => node.published?.text).map(node => node.published.text),
  }));
  $('gameGallery').replaceChildren(...[...favorites,...examples].map(item => {
    const card = document.createElement('article');
    card.className = 'card game-gallery-card';
    const heading = document.createElement('h3');
    heading.textContent = item.name;
    const label = document.createElement('span');
    label.className = 'badge';
    label.textContent = item.entry ? '收藏' : '示例';
    const top = document.createElement('div');
    top.className = 'section-head';
    top.append(heading,label);
    card.append(top);
    if (item.image) {
      const image = document.createElement('img');
      image.className = 'game-gallery-cover';
      image.alt = item.name + '成品缩略图';
      image.src = item.image;
      card.append(image);
    } else {
      const content = document.createElement('pre');
      content.setAttribute('aria-label','成品提示词集合');
      content.textContent = item.prompts.join('\n\n') || '暂无已确认的成品提示词。';
      card.append(content);
    }
    card.append(makeButton(item.entry ? '打开工作流' : '使用模板','btn',null,() => {
      if (item.entry) openSaved(item.entry);
      else requestSwitch(() => createFromTemplate(item.template,item));
    }));
    return card;
  }));
}
function renderHistory() {
  $('gameResume').hidden = !active;
  if (location.hash === '#gamePage') renderGallery();
  if (location.hash !== '#game2d') return;
  const rows = history.map(entry => {
    const row = document.createElement('div');
    row.className = 'toolbar game-history-row';
    const name = document.createElement('strong');
    name.textContent = entry.project.name;
    const button = makeButton('打开','btn',null,() => openSaved(entry));
    button.setAttribute('aria-label','打开 ' + entry.project.name);
    const favorite = makeButton(entry.favorite ? '★ 已收藏' : '☆ 收藏','btn quiet',entry.favorite,() => {
      const entries = history.map(item => item.id === entry.id ? {...item,favorite:!item.favorite} : item);
      if (!writeWorkspace(project,entries,activeId,active,$('gameLibraryStatus'))) return;
      history = entries;
      renderHistory();
    });
    const actions = document.createElement('div');
    actions.className = 'cluster';
    actions.append(favorite,button);
    row.append(name,actions);
    return row;
  });
  $('gameHistoryItems').replaceChildren(...(rows.length ? rows : ['暂无已保存的工作流。']));
}
function requestSwitch(action) {
  if (!isDirty()) {
    action();
    return;
  }
  pendingSwitch = action;
  $('gameLeaveDialog').showModal();
}
function openSave(onSaved = null) {
  afterSave = onSaved;
  $('gameSaveName').value = project.name;
  $('gameSaveStatus').textContent = '';
  $('gameSaveDialog').showModal();
}
$('gameSaveProject').addEventListener('click',() => openSave());
$('gameHistoryBack').addEventListener('click',() => { location.hash = 'game2d'; });
$('gameResume').addEventListener('click',enterEditor);
$('gameDiscard').addEventListener('click',() => {
  const action = pendingSwitch;
  $('gameLeaveDialog').close();
  action();
});
$('gameSaveContinue').addEventListener('click',() => {
  const action = pendingSwitch;
  $('gameLeaveDialog').close();
  openSave(action);
});
$('gameSaveForm').addEventListener('submit',async event => {
  event.preventDefault();
  const status = $('gameSaveStatus');
  const name = $('gameSaveName').value.trim();
  if (!name) { status.textContent = '请输入工作流名称。'; return; }
  const id = activeId || makeId();
  const next = structuredClone({...project,name});
  const entries = [{id,updated:Date.now(),favorite:!!history.find(entry => entry.id === id)?.favorite,project:structuredClone(next)},...history.filter(entry => entry.id !== id)];
  if (!writeWorkspace(next,entries,id,true,status)) return;
  try { await disk.flush('保存工作流：' + name); }
  catch(error) { status.textContent = error.message; return; }
  const action = afterSave;
  history = entries;
  activeId = id;
  active = true;
  project = next;
  $('gameSaveDialog').close();
  renderProjectFields();
  renderBoard();
  $('gameStatus').textContent = '已保存到历史工作流。';
  if (action) action();
});

const canvas = createCanvas($('gameBoardScroll'),$('gameBoard'),$('gameLines'),$('gameZoomLevel'),
  () => project,save,(source,targetId) => {
    const target = find(targetId);
    try {
      connect(project,target,source);
      if (save()) $('gameStatus').textContent = '已连接「' + labelFor(target) + '」。' + upstream(project,target).message;
    } catch (error) { $('gameStatus').textContent = error.message; }
    updateCards();
  });

function gameStatus(node) {
  const dependency = upstream(project,node);
  if (dependency.blocked) return node.parent ? '待确认上游' : '待连接上游';
  if (!node.published) return '草稿';
  return node.published.draft === draftKey(project,node) ? '已保存 v' + node.published.version : '待重新确认';
}

function updateCards() {
  for (const card of $('gameBoard').children) {
    const node = find(card.dataset.node);
    card.querySelector('.game-node-status').textContent = gameStatus(node) + ' · ' + productionLabel(node,draftKey(project,node));
  }
  canvas.draw();
}

function addMissingPositions() {
  const levels = {concept:0,detail:1,views:2,motion:3,sheet:3,frames:4,alpha:5,delivery:6};
  for (const node of project.nodes.filter(item => !item.position)) {
    const x = levels[node.type]*230;
    let y = 0;
    while (project.nodes.some(item => item.position?.x === x && Math.abs(item.position.y-y) < 95)) y += 122;
    node.position = {x,y};
  }
}

// 从业务状态重建节点卡片，位置与视角由画布模块恢复。
function renderBoard() {
  hideNodePreview();
  addMissingPositions();
  $('gameBoardTitle').textContent = project.name || '2D 角色工作流';
  const populated = project.nodes.length > 0;
  for (const id of ['gameBoardScroll','gameBoardHint','gameCanvasToolbar']) $(id).hidden = false;
  $('gameEmpty').hidden = populated;
  renderHistory();
  const cards = project.nodes.map(node => {
    const [,stage,color] = stages.find(([key]) => key === types[node.type].stage);
    const card = document.createElement('div');
    card.className = 'game-node';
    card.dataset.node = node.id;
    card.style.setProperty('--stage',color);
    canvas.setPosition(card,node);
    const button = makeButton('','game-node-open',null,() => openEditor(node));
    const stageLabel = document.createElement('small');
    stageLabel.className = 'game-stage';
    stageLabel.textContent = stage;
    const title = document.createElement('strong');
    title.textContent = labelFor(node);
    const status = document.createElement('small');
    status.className = 'game-node-status';
    status.textContent = gameStatus(node) + ' · ' + productionLabel(node,draftKey(project,node));
    button.append(stageLabel,title,status);
    if (node.image) {
      const image = document.createElement('img');
      image.className = 'game-node-image';
      image.alt = '';
      image.src = node.image;
      image.draggable = false;
      button.classList.add('has-image');
      button.append(image);
    }
    const handle = document.createElement('span');
    handle.className = 'game-handle';
    handle.textContent = '●';
    handle.title = '拖到下游节点建立连线';
    button.addEventListener('pointerenter',event => {
      if (event.pointerType !== 'touch' && !event.buttons) showNodePreview(node,card);
    });
    button.addEventListener('pointerleave',delayHidePreview);
    button.addEventListener('focus',() => {
      if (button.matches(':focus-visible')) showNodePreview(node,card);
    });
    button.addEventListener('blur',delayHidePreview);
    card.append(button,handle);
    return card;
  });
  $('gameBoard').replaceChildren(...cards);
  canvas.restore();
}
$('gameZoomOut').addEventListener('click',() => canvas.zoom(1 / 1.2));
$('gameZoomIn').addEventListener('click',() => canvas.zoom(1.2));
$('gameFit').addEventListener('click',() => canvas.fit());

let previewTimer;
const hover = $('gameHover');
function hideNodePreview() {
  clearTimeout(previewTimer);
  hover.hidden = true;
}
function delayHidePreview() {
  clearTimeout(previewTimer);
  previewTimer = setTimeout(hideNodePreview,240);
}
function showNodePreview(node,card) {
  hideNodePreview();
  if ($('gameEditor').open || !$('gameMenu').hidden || $('gameEdit').hidden) return;
  const text = compose(project,node,labels);
  if (!text) return;
  $('gameHoverTitle').textContent = labelFor(node);
  $('gameHoverText').textContent = text;
  hover.hidden = false;
  const rect = card.getBoundingClientRect();
  const right = rect.right + 8;
  const left = rect.left - hover.offsetWidth - 8;
  const x = right + hover.offsetWidth <= window.innerWidth - 8 ? right : left;
  hover.style.left = Math.max(8,x) + 'px';
  hover.style.top = Math.max(8,Math.min(rect.top,window.innerHeight-hover.offsetHeight-8)) + 'px';
}
hover.addEventListener('pointerenter',() => clearTimeout(previewTimer));
hover.addEventListener('pointerleave',delayHidePreview);
document.addEventListener('pointerdown',event => { if (!hover.contains(event.target)) hideNodePreview(); });
window.addEventListener('scroll',event => { if (!hover.contains(event.target)) hideNodePreview(); },true);
window.addEventListener('hashchange',hideNodePreview);
document.addEventListener('keydown',event => { if (event.key === 'Escape') hideNodePreview(); });
document.querySelectorAll('[data-game-placeholder]').forEach(button => button.addEventListener('click',() => {
  $('gameTypeStatus').textContent = button.dataset.gamePlaceholder + ' 工作流暂未开放。';
}));

function shortcutControls(node,key,builtin,input,onChange) {
  const container = document.createElement('div');
  const chips = document.createElement('div');
  chips.className = 'cluster spaced';
  function render() {
    const custom = node.shortcuts?.[key] || [];
    chips.replaceChildren(...[...new Set([...builtin,...custom])].map(word => makeButton(word,'chip',null,() => {
      if (input.value.split(/[、，,\n]/).some(item => item.trim() === word)) return;
      const next = [input.value.trim(),word].filter(Boolean).join('、');
      if (next.length > input.maxLength) return;
      input.value = next;
      onChange(next);
    })));
  }
  const controls = document.createElement('div');
  controls.className = 'cluster game-quick-form';
  const customInput = document.createElement('input');
  customInput.maxLength = 100;
  customInput.placeholder = '输入自定义快捷词';
  customInput.setAttribute('aria-label','自定义快捷词');
  const status = document.createElement('span');
  status.className = 'game-quick-note';
  status.setAttribute('role','status');
  function add() {
    const word = customInput.value.trim();
    if (!word) { status.textContent = '请输入快捷词。'; return; }
    const custom = node.shortcuts?.[key] || [];
    if ([...builtin,...custom].includes(word)) { status.textContent = '此项已有该快捷词。'; return; }
    if (custom.length >= 50) { status.textContent = '此项最多添加 50 个快捷词。'; return; }
    (node.shortcuts ||= {})[key] = [...custom,word];
    customInput.value = '';
    status.textContent = '已添加，可点击使用。';
    render();
    save(status);
  }
  customInput.addEventListener('keydown',event => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    add();
  });
  controls.append(customInput,makeButton('新增快捷词','btn quiet',null,add),status);
  container.append(chips,controls);
  render();
  return container;
}

function fieldControl(spec,value,onChange,node = null) {
  const label = document.createElement('label');
  label.textContent = spec.label;
  const input = document.createElement(node ? 'textarea' : 'input');
  input.placeholder = spec.placeholder;
  input.maxLength = 1500;
  input.value = value || '';
  if (node) input.rows = 2;
  input.addEventListener('input',() => onChange(input.value));
  label.append(input);
  const box = document.createElement('div');
  box.append(label);
  if (node) {
    box.className = 'game-field-row';
    box.append(shortcutControls(node,'field:' + spec.key,spec.options || [],input,onChange));
  }
  return box;
}

function renderProjectFields() {
  const name = {label:'工作流名称',placeholder:'填写项目名称'};
  $('gameWorkflowFields').replaceChildren(fieldControl(name,project.name,value => {
    project.name = value;
    save();
    $('gameBoardTitle').textContent = project.name || '2D 角色工作流';
  }));
  $('gameProjectFields').replaceChildren(...assetFields.map(spec => fieldControl(spec,project.asset[spec.key],value => {
    project.asset[spec.key] = value;
    save();
    updateCards();
  })).map((box,index) => {
    const spec = assetFields[index];
    const label = document.createElement('label');
    label.className = 'game-check';
    const lock = document.createElement('input');
    lock.type = 'checkbox';
    lock.checked = (project.assetLocks || []).includes(spec.key);
    lock.addEventListener('change',() => {
      project.assetLocks = lock.checked ? [...new Set([...(project.assetLocks || []),spec.key])] :
        (project.assetLocks || []).filter(key => key !== spec.key);
      save();
      updateCards();
    });
    label.append(lock,'锁定此项，所有节点保持一致');
    box.append(label);
    return box;
  }));
  renderSpecFields($('gameProjectSpec'),project.spec || {},false);
}

function sources(select,node) {
  const allowed = project.nodes.filter(parent => !connectionError(project,node,parent));
  optionsFor(select,[['','未连接'],...allowed.map(parent => [parent.id,labelFor(parent) + (parent.published ?
    ' · v' + parent.published.version : ' · 未保存')])]);
  select.value = node.parent || '';
  select.disabled = types[node.type].from.length === 0;
}

function renderUpstream() {
  const dependency = upstream(project,editing);
  $('gameUpstreamStatus').textContent = dependency.message;
  $('gameUpstreamStatus').classList.toggle('game-warning',!!dependency.blocked);
  const input = liveInput(project,editing,labels);
  $('gameUpstream').hidden = !editing.parent && !editing.snapshot;
  $('gameUpstream').querySelector('summary').textContent = editing.parent ?
    '查看实时同步的上游内容' : '查看断开前的上游成品';
  $('gameUpstreamText').textContent = editing.parent ? input || '上游暂无可同步的内容。' : editing.snapshot?.text || '';
  $('gameSavedOutput').hidden = !editing.published;
  $('gameSavedTitle').textContent = '查看已确认成品' + (editing.published ? ' v' + editing.published.version : '');
  $('gameSavedText').textContent = editing.published?.text || '';
}

function renderPreview() {
  const direction = directions.find(([code]) => code === selectedDirection);
  const preview = compose(project,editing,labels,direction);
  $('gameResult').textContent = preview || '填写角色设想或选择约束后，预览会自动更新。';
  $('gameCopy').disabled = !preview;
}
function refreshEditor(message = '') {
  renderUpstream();
  renderPreview();
  $('gameEditorStatus').textContent = message || gameStatus(editing);
  renderSpecIssues();
  const inheritance = inheritanceIssues(project,editing);
  $('gameInheritanceIssues').textContent = [...inheritance.errors.map(text => '⚠ ' + text),
    ...inheritance.warnings.map(text => '提醒 · ' + text)].join('\n');
  $('gameProductionCurrent').textContent = '当前进度：' + productionLabel(editing,draftKey(project,editing));
  updateCards();
}

// 字段按节点类型筛选；来源提示和显式覆盖开关紧邻对应参数。
function renderSpecFields(container,values,inNode) {
  const inherited = inNode ? resolvedSpecs(project,editing,false) : null;
  const specifications = inNode ? specFieldsFor(editing.type) : projectSpecFields;
  if (inNode) {
    $('gameSpecSection').hidden = !specifications.length;
    $('gameSpecTitle').textContent = types[editing.type].label + ' · 制作要求';
  }
  container.replaceChildren(...specifications.map(spec => {
    const label = document.createElement('label');
    label.textContent = spec.label;
    const input = document.createElement(spec.options ? 'select' : 'input');
    input.dataset.spec = spec.key;
    if (spec.options) optionsFor(input,[[ '',inNode ? '自动继承' : '未指定'],...spec.options]);
    else if (spec.min !== undefined) {
      input.type = 'number';
      input.min = spec.min;
      input.max = spec.max;
      input.step = spec.step;
      input.placeholder = inNode ? inherited.values[spec.key] || '继承值未指定' : '未指定';
    } else {
      input.maxLength = 200;
      input.placeholder = inNode ? inherited.values[spec.key] || spec.placeholder : spec.placeholder;
    }
    input.value = values[spec.key] || '';
    input.setAttribute('aria-label',spec.label);
    label.append(input);
    if (inNode) {
      const origin = document.createElement('small');
      origin.className = 'game-spec-origin';
      const sourceId = inherited.origin[spec.key];
      const source = find(sourceId);
      const inheritedText = spec.options?.find(([key]) => key === inherited.values[spec.key])?.[1] || inherited.values[spec.key];
      const describe = () => {
        origin.textContent = input.value ? '当前节点设置' : inheritedText ?
          '继承 ' + (source ? labelFor(source) : '项目命名规则') + '：' + inheritedText : '尚无继承值';
      };
      describe();
      label.append(origin);
      input.addEventListener('input',describe);
      if (['width','height','order'].includes(spec.key)) {
        const control = document.createElement('div');
        control.className = 'game-check';
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.setAttribute('aria-label','允许覆盖' + spec.label);
        checkbox.checked = (editing.specOverrides || []).includes(spec.key);
        checkbox.addEventListener('change',() => {
          editing.specOverrides = checkbox.checked ? [...new Set([...(editing.specOverrides || []),spec.key])] :
            (editing.specOverrides || []).filter(key => key !== spec.key);
          refreshEditor();
          save($('gameEditorStatus'));
        });
        control.append(checkbox,'允许本节点覆盖上游此项');
        label.append(control);
      }
    }
    input.addEventListener('input',() => {
      const target = inNode ? editing : project;
      (target.spec ||= {})[spec.key] = input.value;
      if (inNode) refreshEditor();
      else updateCards();
      save(inNode ? $('gameEditorStatus') : $('gameStatus'));
    });
    return label;
  }));
}
function renderSpecIssues() {
  const issues = validateSpecs(project,editing);
  $('gameSpecIssues').textContent = [
    ...issues.errors.map(text => '⚠ ' + text),
    ...issues.warnings.map(text => '提醒 · ' + text),
  ].join('\n') || '规范检查通过。';
}

// 制作状态和验收文字先保留在表单，点击保存制作进度后提交。
let productionForm;
const emptyProduction = () => ({state:'planned',items:[],checks:[],review:''});
function openProduction() {
  productionForm = structuredClone(editing.production || emptyProduction());
  $('gameProductionStatus').textContent = '';
  optionsFor($('gameArtifactKind'),artifactKinds);
  for (const id of ['gameArtifactName','gameArtifactLocation','gameArtifactNote']) $(id).value = '';
  $('gameProductionReview').value = productionForm.review;
  $('gameProductionChecks').replaceChildren(...checklistFor(editing.type).map(([key,label]) => {
    const element = document.createElement('label');
    element.className = 'game-check';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = productionForm.checks.includes(key);
    box.addEventListener('change',() => {
      productionForm.checks = box.checked ? [...new Set([...productionForm.checks,key])] : productionForm.checks.filter(item => item !== key);
      $('gameProductionStatus').textContent = '制作进度有未保存修改。';
    });
    element.append(box,label);
    return element;
  }));
  renderProductionStates();
  renderArtifacts();
}
function renderProductionStates() {
  $('gameProductionStates').replaceChildren(...productionStates.map(([key,label]) =>
    makeButton(label,'category',productionForm.state === key,() => {
      productionForm.state = key;
      renderProductionStates();
      $('gameProductionStates').querySelector('[aria-pressed=true]').focus();
      $('gameProductionStatus').textContent = '点击「保存制作进度」提交状态。';
    })));
}
function renderArtifacts() {
  $('gameArtifactRows').replaceChildren(...productionForm.items.map(item => {
    const row = document.createElement('div');
    row.className = 'game-artifact-row';
    const title = document.createElement('strong');
    title.textContent = artifactKinds.find(([key]) => key === item.kind)[1] + ' · ' + item.name;
    const location = document.createElement('small');
    location.textContent = item.location + (item.note ? ' · ' + item.note : '');
    row.append(title,location,makeButton('移除记录','btn quiet',null,() => {
      const next = productionForm.items.filter(value => value.id !== item.id);
      commitArtifacts(next);
    }));
    return row;
  }));
}
// 产物引用会进入下游提示词，增删后需立即刷新预览和过期状态。
function commitArtifacts(items) {
  const previous = editing.production;
  editing.production = {...(previous || emptyProduction()),items};
  if (!save($('gameProductionStatus'))) {
    if (previous) editing.production = previous;
    else delete editing.production;
    return false;
  }
  productionForm.items = items;
  refreshEditor();
  renderArtifacts();
  $('gameProductionStatus').textContent = '产物记录已保存并同步到下游。';
  return true;
}
$('gameArtifactAdd').addEventListener('click',() => {
  const name = $('gameArtifactName').value.trim();
  const location = $('gameArtifactLocation').value.trim();
  const status = $('gameProductionStatus');
  if (!name || !location) { status.textContent = '请填写产物名称和路径或链接。'; return; }
  if (productionForm.items.length >= 100) { status.textContent = '每个节点最多记录 100 条产物。'; return; }
  if (productionForm.items.some(item => item.location === location && item.name === name)) {
    status.textContent = '已存在相同的产物记录。'; return;
  }
  const item = {id:makeId(),kind:$('gameArtifactKind').value,name,location,note:$('gameArtifactNote').value.trim()};
  if (commitArtifacts([...productionForm.items,item])) {
    for (const id of ['gameArtifactName','gameArtifactLocation','gameArtifactNote']) $(id).value = '';
  }
});
$('gameProductionReview').addEventListener('input',event => {
  productionForm.review = event.target.value;
  $('gameProductionStatus').textContent = '制作进度有未保存修改。';
});
$('gameProductionSave').addEventListener('click',() => {
  const draft = draftKey(project,editing);
  const errors = [...inheritanceIssues(project,editing).errors,...productionErrors(project,{...editing,production:productionForm},draft)];
  if (errors.length) { $('gameProductionStatus').textContent = errors.join(' '); return; }
  const previous = editing.production;
  editing.production = structuredClone(productionForm);
  if (productionForm.state === 'accepted') editing.production.basis = draft;
  if (!save($('gameProductionStatus'))) {
    if (previous) editing.production = previous;
    else delete editing.production;
    return;
  }
  refreshEditor();
  $('gameProductionStatus').textContent = '制作进度已保存。';
});
function gameGeneralChanged(value) {
  if (editing.generalModes?.[general] === 'inherit') {
    editing.generalModes[general] = 'append';
    $('gameGeneralMode').value = 'append';
    $('gameGeneral').disabled = false;
  }
  editing.general[general] = value;
  refreshEditor();
  save($('gameEditorStatus'));
  renderGeneralTerms();
}

function renderGeneralTerms() {
  const input = $('gameGeneral');
  const selected = input.value.split(/[、，,\n]/).map(value => value.trim()).filter(Boolean);
  const available = new Map();
  for (const row of allTermRows().filter(item => item.key === general)) {
    if (row.group === '视频瑕疵' && editing.type !== 'motion') continue;
    if (!available.has(row.group)) available.set(row.group,new Set());
    available.get(row.group).add(row.word);
  }
  $('gameGeneralTerms').replaceChildren();
  for (const [group,words] of available) {
    const section = document.createElement('section');
    const title = document.createElement('div');
    title.className = 'term-heading';
    const exclusive = singleChoiceDimensions.has(general) ? [...available.values()].flatMap(set => [...set]) :
      singleChoiceGroups[general]?.has(group) ? [...words] : [];
    title.textContent = group + (exclusive.length ? ' · 单选' : '');
    const chips = document.createElement('div');
    chips.className = 'cluster';
    for (const word of words) chips.append(makeButton(word,'chip',selected.includes(word),() => {
      const next = selected.includes(word) || exclusive.length ? chooseTerm(selected,word,exclusive).join('、') :
        [input.value.trim(),word].filter(Boolean).join('、');
      if (next.length > input.maxLength) return;
      input.value = next;
      gameGeneralChanged(next);
      [...$('gameGeneralTerms').querySelectorAll('button')].find(button => button.textContent === word)?.focus();
    }));
    section.append(title,chips);
    $('gameGeneralTerms').append(section);
  }
}

function renderGeneral() {
  const video = new Set(['motion','sequence','sound','duration']);
  const keys = Object.keys(catalog).filter(key => editing.type === 'motion' || !video.has(key));
  $('gameGeneralButtons').replaceChildren(...keys.map(key => makeButton(labels[key],'dimension',
    general === key,() => {
      general = key;
      renderGeneral();
      $('gameGeneralButtons').querySelector('[aria-pressed=true]').focus();
    })));
  $('gameGeneralLabel').textContent = labels[general] + ' · 自定义编辑';
  $('gameGeneralMode').value = editing.generalModes?.[general] || 'append';
  $('gameGeneral').disabled = editing.generalModes?.[general] === 'inherit';
  const inherited = resolvedGeneral(project,editing,false)[general] || [];
  $('gameGeneralSource').textContent = inherited.length ? '上游内容：' +
    inherited.map(item => (find(item.source) ? labelFor(find(item.source)) : '上游') + ' · ' + item.value).join('；') : '上游尚未提供此维度。';
  $('gameGeneral').value = editing.general[general] || '';
  $('gameGeneralQuick').replaceChildren(shortcutControls(editing,'general:' + general,[],
    $('gameGeneral'),gameGeneralChanged));
  renderGeneralTerms();
}

function renderDirections() {
  $('gameDirections').hidden = editing.type !== 'motion';
  const options = [['','八方总览'],...directions.map(([code,label]) => [code,label.split('（')[0]])];
  $('gameDirections').replaceChildren(...options.map(([code,label]) =>
    makeButton(label,'category',code === selectedDirection,() => {
      selectedDirection = code;
      renderDirections();
      $('gameDirections').querySelector('[aria-pressed=true]').focus();
      renderPreview();
    })));
}

$('gameGeneralMode').addEventListener('change',() => {
  (editing.generalModes ||= {})[general] = $('gameGeneralMode').value;
  renderGeneral();
  refreshEditor();
  save($('gameEditorStatus'));
});
function openEditor(node) {
  hideNodePreview();
  editing = node;
  general = 'subject';
  selectedDirection = '';
  $('gameEditorTitle').textContent = labelFor(node);
  $('gameFormat').textContent = types[node.type].format;
  sources($('gameSource'),node);
  $('gameUpstream').open = false;
  $('gameSavedOutput').open = false;
  $('gameNodeFields').replaceChildren(...types[node.type].fields.map(spec =>
    fieldControl(spec,node.fields[spec.key],value => {
      node.fields[spec.key] = value;
      refreshEditor();
      save($('gameEditorStatus'));
    },node)));
  renderAssetOverrides();
  renderGeneral();
  renderDirections();
  renderSpecFields($('gameNodeSpec'),node.spec || {},true);
  openProduction();
  refreshEditor();
  renderNodeImage();
  $('gameImageStatus').textContent = '';
  if (!$('gameEditor').open) $('gameEditor').showModal();
  $('gameEditor').querySelector('.game-editor-body').scrollTop = 0;
}

optionsFor($('gameNodeType'),Object.entries(types).map(([key,type]) => [key,type.label]));
let changingNode = null;
let nodePosition = null;

function newNodeOptions() {
  const type = $('gameNodeType').value;
  const object = $('gameObject');
  object.required = !!types[type].repeat;
  object.hidden = !object.required;
  $('gameObjectLabel').hidden = object.hidden;
}
$('gameNodeType').addEventListener('change',newNodeOptions);
$('gameObject').addEventListener('input',newNodeOptions);

// 新建只选择节点类型，先创建独立节点，再在画布上连线。
function openNodeForm(node = null,point = null) {
  changingNode = node;
  nodePosition = point;
  $('gameNewTitle').textContent = node ? '修改节点类型' : '添加节点';
  $('gameSubmitNode').textContent = node ? '应用修改' : '创建节点';
  $('gameNodeType').value = node?.type || (project.nodes.length ? 'detail' : 'concept');
  $('gameObject').value = node?.object || '';
  $('gameNewStatus').textContent = '';
  newNodeOptions();
  $('gameNewDialog').showModal();
}
$('gameNewNode').addEventListener('click',() => openNodeForm());
$('gameNewForm').addEventListener('submit',event => {
  event.preventDefault();
  try {
    const old = changingNode;
    const type = $('gameNodeType').value;
    const object = $('gameObject').value;
    let parent = old ? find(old.parent) : null;
    const node = candidate(old ? {...project,nodes:project.nodes.filter(item => item !== old)} : project,
      type,object,old?.id || makeId());
    if (old) {
      const changed = old.type !== node.type || old.object !== node.object;
      node.position = old.position;
      node.general = old.general;
      if (old.assetOverrides) node.assetOverrides = {...old.assetOverrides};
      if (old.generalModes) node.generalModes = {...old.generalModes};
      if (old.versions || old.published) node.versions = nodeVersions(old);
      if (!changed && old.specOverrides) node.specOverrides = [...old.specOverrides];
      if (old.image) node.image = old.image;
      if (old.spec) node.spec = {...old.spec};
      if (!changed && old.production) node.production = old.production;
      if (changed && old.shortcuts) node.shortcuts = Object.fromEntries(Object.entries(old.shortcuts)
        .filter(([key]) => key.startsWith('general:')));
      if (!changed) Object.assign(node,old);
      if (connectionError(project,node,parent)) parent = null;
      connect(project,node,parent);
      const children = project.nodes.filter(child => child.parent === old.id);
      const invalid = children.filter(child => connectionError(project,child,node));
      const warning = [
        changed ? '修改节点类型或标识会重置专用字段和已确认成品，保留通用内容。' : '',
        old.parent && !parent ? '当前上游连线将断开。' : '',
        invalid.length ? invalid.length + ' 条不兼容的下游连线将断开。' : '',
      ].filter(Boolean).join(' ');
      if (warning && !confirm(warning + ' 继续吗？')) return;
      for (const child of invalid) child.parent = '';
      project.nodes = project.nodes.map(item => item === old ? node : item);
    } else {
      node.position = canvas.atPoint(nodePosition || undefined);
      if (!nodePosition) {
        const near = project.nodes.filter(item => Math.abs(item.position.x-node.position.x) < 190);
        while (near.some(item => Math.abs(item.position.y-node.position.y) < 88)) node.position.y += 92;
      }
      project.nodes.push(node);
    }
    save();
    $('gameNewDialog').close();
    renderBoard();
    openEditor(node);
  } catch (error) { $('gameNewStatus').textContent = error.message; }
});

const menu = $('gameMenu');
const viewport = $('gameBoardScroll');
let menuNode = null;
let menuPoint = null;
function closeMenu() { menu.hidden = true; }
viewport.addEventListener('contextmenu',event => {
  event.preventDefault();
  hideNodePreview();
  const card = event.target.closest('.game-node');
  const frame = viewport.getBoundingClientRect();
  const x = event.clientX || (card?.getBoundingClientRect().left ?? frame.left) + 12;
  const y = event.clientY || (card?.getBoundingClientRect().top ?? frame.top) + 12;
  menuNode = card ? find(card.dataset.node) : null;
  menuPoint = {x:x-frame.left,y:y-frame.top};
  $('gameMenuType').hidden = !menuNode;
  $('gameMenuDelete').hidden = !menuNode;
  menu.hidden = false;
  menu.style.left = Math.max(4,Math.min(x,window.innerWidth-menu.offsetWidth-4)) + 'px';
  menu.style.top = Math.max(4,Math.min(y,window.innerHeight-menu.offsetHeight-4)) + 'px';
  $('gameMenuAdd').focus({preventScroll:true});
});
document.addEventListener('pointerdown',event => { if (!menu.contains(event.target)) closeMenu(); });
window.addEventListener('scroll',closeMenu,true);
window.addEventListener('hashchange',closeMenu);
menu.addEventListener('keydown',event => {
  if (event.key === 'Escape') { closeMenu(); viewport.focus({preventScroll:true}); }
  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
  event.preventDefault();
  const items = [...menu.querySelectorAll('button:not([hidden])')];
  items[(items.indexOf(document.activeElement) + (event.key === 'ArrowUp' ? items.length-1 : 1)) % items.length].focus();
});
$('gameMenuAdd').addEventListener('click',() => { closeMenu(); openNodeForm(null,menuPoint); });
$('gameMenuType').addEventListener('click',() => { closeMenu(); if (menuNode) openNodeForm(menuNode); });
$('gameMenuDelete').addEventListener('click',() => { closeMenu(); if (menuNode) deleteNode(menuNode); });

$('gameTemplateOptions').replaceChildren(...templates.map(([key,label,description]) => {
  const option = document.createElement('label');
  option.className = 'game-template-option';
  const input = document.createElement('input');
  input.type = 'radio';
  input.name = 'template';
  input.value = key;
  input.defaultChecked = key === 'standard';
  const copy = document.createElement('span');
  const title = document.createElement('strong');
  title.textContent = label;
  const detail = document.createElement('small');
  detail.textContent = description;
  copy.append(title,detail);
  option.append(input,copy);
  return option;
}));
function openTemplates() {
  requestSwitch(() => {
    $('gameTemplateForm').reset();
    $('gameTemplateDialog').showModal();
  });
}
$('gameNewProject').addEventListener('click',openTemplates);
function createFromTemplate(template,example = null) {
  const next = newProject();
  starterRoute(next,makeId,template);
  if (example) {
    next.name = example.name;
    next.nodes[0].fields.idea = example.prompts[0].replace('角色概念：','');
    if (template === 'standard') {
      next.nodes.find(node => node.type === 'motion').fields.action = example.prompts[1].replace('待机动作：','');
      next.nodes.find(node => node.type === 'delivery').fields.exports = example.prompts[2].replace('精灵图交付：','');
    } else next.nodes.find(node => node.type === 'sheet').fields.grid = example.prompts[1].replace('精灵图：','');
  }
  switchProject(next);
  $('gameStatus').textContent = project.nodes.length ?
    '模板已创建。点击「角色概念」开始编辑。' : '空白画布已创建。';
}
$('gameTemplateForm').addEventListener('submit',event => {
  event.preventDefault();
  const template = new FormData(event.currentTarget).get('template');
  $('gameTemplateDialog').close();
  createFromTemplate(template);
});

function renderNodeImage() {
  const preview = $('gameImagePreview');
  preview.hidden = !editing.image;
  $('gameImageRemove').hidden = !editing.image;
  if (editing.image) preview.src = editing.image;
  else preview.removeAttribute('src');
}
$('gameImageAdd').addEventListener('click',() => $('gameImageFile').click());
let imageRequest = 0;
$('gameImageFile').addEventListener('change',async () => {
  const input = $('gameImageFile');
  const file = input.files[0];
  input.value = '';
  if (!file || !editing) return;
  const node = editing;
  const request = ++imageRequest;
  const status = $('gameImageStatus');
  try {
    if (!['image/png','image/jpeg','image/webp'].includes(file.type) || file.size > 10000000) {
      throw Error('请选择 10 MB 以内的 PNG、JPEG 或 WebP 图片。');
    }
    const bitmap = await createImageBitmap(file);
    let thumbnail;
    try {
      const scale = Math.min(1,384 / Math.max(bitmap.width,bitmap.height));
      const surface = document.createElement('canvas');
      surface.width = Math.max(1,Math.round(bitmap.width * scale));
      surface.height = Math.max(1,Math.round(bitmap.height * scale));
      surface.getContext('2d').drawImage(bitmap,0,0,surface.width,surface.height);
      thumbnail = surface.toDataURL('image/webp',.85);
    } finally { bitmap.close(); }
    if (editing !== node || imageRequest !== request) return;
    if (thumbnail.length > 360000) throw Error('缩略图体积过大，请换一张图片。');
    const previous = node.image;
    node.image = thumbnail;
    if (!save(status)) {
      if (previous) node.image = previous;
      else delete node.image;
      return;
    }
    renderNodeImage();
    renderBoard();
    status.textContent = '已保存缩略图。';
  } catch(error) {
    if (editing === node && imageRequest === request) status.textContent = error.message || '图片无法读取。';
  }
});
$('gameImageRemove').addEventListener('click',() => {
  ++imageRequest;
  const previous = editing.image;
  delete editing.image;
  if (!save($('gameImageStatus'))) {
    editing.image = previous;
    return;
  }
  renderNodeImage();
  renderBoard();
  $('gameImageStatus').textContent = '已移除缩略图。';
});
$('gameSource').addEventListener('change',() => {
  try {
    connect(project,editing,find($('gameSource').value));
    refreshEditor();
    save($('gameEditorStatus'));
  } catch (error) {
    $('gameEditorStatus').textContent = error.message;
    $('gameSource').value = editing.parent;
  }
});
$('gameGeneral').addEventListener('input',event => gameGeneralChanged(event.target.value));
$('gameEditor').addEventListener('close',() => { editing = null; });
$('gameCopy').addEventListener('click',async () => {
  try {
    await navigator.clipboard.writeText($('gameResult').textContent);
    $('gameEditorStatus').textContent = '已复制当前预览。';
  } catch { $('gameEditorStatus').textContent = '无法访问剪贴板，可选中预览文字手动复制。'; }
});
$('gamePublish').addEventListener('click',() => {
  try {
    const published = publish(project,editing,labels);
    refreshEditor('已确认 v' + published.version + '。');
    if (save($('gameEditorStatus'))) {
      $('gameStatus').textContent = '「' + labelFor(editing) + '」已确认 v' + published.version + '。';
      $('gameEditor').close();
    }
  } catch(error) { $('gameEditorStatus').textContent = error.message; }
});
function deleteNode(node) {
  const children = project.nodes.filter(child => child.parent === node.id);
  const note = children.length ? ' ' + children.length + ' 个下游将断开，已确认的成品保留。' : '';
  if (!confirm('删除「' + labelFor(node) + '」？' + note)) return;
  for (const child of children) child.parent = '';
  project.nodes = project.nodes.filter(item => item !== node);
  if ($('gameEditor').open) $('gameEditor').close();
  save();
  renderBoard();
}
$('gameDelete').addEventListener('click',() => deleteNode(editing));
$('gameExport').addEventListener('click',() => {
  const url = URL.createObjectURL(new Blob([JSON.stringify(project,null,2)],{type:'application/json'}));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'PromptFlows-2D角色工作流.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url),1000);
});
$('gameImport').addEventListener('click',() => $('gameFile').click());
$('gameFile').addEventListener('change',async () => {
  const file = $('gameFile').files[0];
  $('gameFile').value = '';
  if (!file) return;
  try {
    if (file.size > 64000000) throw Error('请选择 64 MB 以内的工作流 JSON。');
    const next = validateProject(JSON.parse(await file.text()));
    requestSwitch(() => {
      switchProject(next);
      $('gameStatus').textContent = '已导入工作流。';
    });
  } catch(error) { $('gameLibraryStatus').textContent = error.message; }
});
// 明确展示继承来源，锁定项只能恢复继承，不能从节点端解锁。
function renderAssetOverrides() {
  const inherited = resolvedAssets(project,editing,false);
  const effective = resolvedAssets(project,editing);
  $('gameAssetOverrides').replaceChildren(...assetFields.map(spec => {
    const row = document.createElement('div');
    row.className = 'game-inherit-row';
    const label = document.createElement('label');
    label.textContent = spec.label;
    const locked = (project.assetLocks || []).includes(spec.key);
    const mode = document.createElement('select');
    mode.setAttribute('aria-label',spec.label + '继承方式');
    const hasOverride = Object.hasOwn(editing.assetOverrides || {},spec.key);
    optionsFor(mode,[['inherit','沿用项目或上游'],['override','当前节点覆盖']]);
    mode.value = hasOverride ? 'override' : 'inherit';
    mode.disabled = locked;
    const source = document.createElement('div');
    source.className = 'muted';
    const sourceId = inherited.origin[spec.key];
    source.textContent = '继承来源：' + (sourceId === 'project' ? '项目' : find(sourceId) ? labelFor(find(sourceId)) : '尚未设置') +
      (locked ? ' · 项目已锁定' : '');
    const inheritedValue = document.createElement('div');
    inheritedValue.className = 'game-inherit-value';
    inheritedValue.textContent = inherited.values[spec.key] || '继承值为空';
    const input = document.createElement('textarea');
    input.rows = 2;
    input.maxLength = 1500;
    input.setAttribute('aria-label',spec.label + '覆盖内容');
    input.value = hasOverride ? editing.assetOverrides[spec.key] : effective.values[spec.key] || '';
    input.hidden = !hasOverride;
    input.disabled = locked;
    input.placeholder = '填写覆盖内容；留空表示本分支不使用此项。';
    input.addEventListener('input',() => {
      (editing.assetOverrides ||= {})[spec.key] = input.value;
      refreshEditor();
      save($('gameEditorStatus'));
    });
    function inherit() {
      if (editing.assetOverrides) delete editing.assetOverrides[spec.key];
      renderAssetOverrides();
      refreshEditor();
      save($('gameEditorStatus'));
    }
    mode.addEventListener('change',() => {
      if (mode.value === 'inherit') { inherit(); return; }
      (editing.assetOverrides ||= {})[spec.key] = inherited.values[spec.key] || '';
      renderAssetOverrides();
      refreshEditor();
      save($('gameEditorStatus'));
    });
    row.append(label,source,inheritedValue,mode,input);
    if (hasOverride) row.append(makeButton('恢复继承','btn quiet',null,inherit));
    return row;
  }));
}

// 历史成品与当前草稿分别读取，比较操作不会修改历史。
function renderVersionComparison() {
  const versions = nodeVersions(editing);
  const from = versions.find(version => String(version.version) === $('gameVersionFrom').value);
  const to = $('gameVersionTo').value === 'draft' ? {text:compose(project,editing,labels)} :
    versions.find(version => String(version.version) === $('gameVersionTo').value);
  const rows = diffLines(from?.text || '',to?.text || '');
  const changed = rows.filter(row => row.kind !== 'same');
  $('gameVersionDiff').replaceChildren(...(changed.length ? rows : [{kind:'same',text:'内容相同。'}]).map(row => {
    const line = document.createElement('div');
    line.className = row.kind === 'add' ? 'added' : row.kind === 'remove' ? 'removed' : 'same';
    line.textContent = (row.kind === 'add' ? '+ ' : row.kind === 'remove' ? '− ' : '  ') + row.text;
    return line;
  }));
  $('gameVersionText').textContent = from?.text || '';
  $('gameVersionCopy').disabled = !from;
  $('gameVersionRestore').disabled = !from?.input || from.input.type !== editing.type || from.input.object !== editing.object;
  $('gameVersionInfo').textContent = from ? 'v' + from.version + (from.createdAt ? ' · ' + new Date(from.createdAt).toLocaleString() : '') +
    '。绿色为新增，红色为移除。' + (!from.input ? '此旧版仅包含文本，可复制参考。' : '') : '确认节点成品后，将在这里保留版本。';
}
$('gameVersions').addEventListener('click',() => {
  const versions = nodeVersions(editing);
  optionsFor($('gameVersionFrom'),versions.map(version => [String(version.version),'v' + version.version]));
  optionsFor($('gameVersionTo'),[['draft','当前草稿'],...versions.map(version => [String(version.version),'v' + version.version])]);
  $('gameVersionFrom').value = versions.at(-1)?.version || '';
  $('gameVersionStatus').textContent = '';
  renderVersionComparison();
  $('gameVersionsDialog').showModal();
});
$('gameVersionFrom').addEventListener('change',renderVersionComparison);
$('gameVersionTo').addEventListener('change',renderVersionComparison);
$('gameVersionCopy').addEventListener('click',async () => {
  try {
    await navigator.clipboard.writeText($('gameVersionText').textContent);
    $('gameVersionStatus').textContent = '已复制该版本。';
  } catch { $('gameVersionStatus').textContent = '可从全文区域选中并复制。'; }
});
$('gameVersionRestore').addEventListener('click',() => {
  const version = nodeVersions(editing).find(entry => String(entry.version) === $('gameVersionFrom').value);
  if (!confirm('将本节点的编辑字段恢复到 v' + version.version + '？当前上游继续实时继承，恢复后需要重新确认。')) return;
  restoreNodeVersion(editing,version);
  $('gameVersionsDialog').close();
  openEditor(editing);
  refreshEditor('已恢复 v' + version.version + ' 的本节点输入，请检查当前继承内容后确认。');
  save($('gameEditorStatus'));
});

function downloadJSON(name,data) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url),1000);
}
const currentWorkspace = () => ({project,history,activeId,active});
$('gameWorkspaceExport').addEventListener('click',() => {
  downloadJSON('PromptFlows-完整工作流备份.json',{format:'promptflows-workspace',version:1,exportedAt:Date.now(),state:currentWorkspace()});
});
$('gameStorageRetry').addEventListener('click',async () => {
  try { await disk.retry(); } catch(error) { $('gameStorageStatus').textContent = error.message; }
});
$('gameStorageReload').addEventListener('click',async () => {
  if (!confirm('加载本机版本会替换本页当前内容。请先使用「导出全部工作流」保留尚未同步的改动。继续吗？')) return;
  try {
    const state = await disk.remote();
    if (state) validateWorkspace(state);
    location.reload();
  } catch(error) { $('gameStorageStatus').textContent = error.message; }
});
$('gameMigrate').addEventListener('click',async () => {
  try {
    const next = [...history];
    const seen = new Set(next.map(entry => contentKey(entry.project)));
    const candidates = [...legacyState.history.map(entry => entry.project),
      ...(hasWork(legacyState.project) ? [legacyState.project] : [])];
    let added = 0;
    for (const value of candidates) {
      const imported = validateProject(structuredClone(value));
      const signature = contentKey(imported);
      if (seen.has(signature)) continue;
      seen.add(signature);
      next.push({id:makeId(),updated:Date.now(),favorite:false,project:imported});
      added++;
    }
    if (!writeWorkspace(project,next,activeId,active,$('gameStorageStatus'))) return;
    await disk.flush('导入浏览器旧工作流');
    history = next;
    localStorage.setItem('promptflows.migrated.' + workspaceId,'yes');
    $('gameMigrate').hidden = true;
    renderHistory();
    $('gameStorageStatus').textContent = '已将 ' + added + ' 份浏览器工作流归档到本机。';
  } catch(error) { $('gameStorageStatus').textContent = error.message; }
});

async function renderBackups() {
  $('gameBackupRows').textContent = '正在读取本机备份…';
  try {
    const entries = await disk.backups();
    $('gameBackupRows').replaceChildren(...(entries.length ? entries.map(entry => {
      const row = document.createElement('div');
      row.className = 'toolbar game-history-row';
      const name = document.createElement('span');
      name.textContent = new Date(entry.created).toLocaleString() + ' · ' + entry.reason;
      const actions = document.createElement('div');
      actions.className = 'cluster';
      actions.append(makeButton('导出','btn',null,async () => {
        try {
          const state = validateWorkspace(await disk.backup(entry.id));
          downloadJSON('PromptFlows-工作区备份-' + entry.id + '.json',{format:'promptflows-workspace',version:1,state});
        } catch(error) { $('gameBackupStatus').textContent = error.message; }
      }),makeButton('恢复','btn',null,async () => {
        try {
          const state = validateWorkspace(await disk.backup(entry.id));
          if (!confirm('恢复此备份将替换当前草稿和历史工作流。恢复前会自动备份当前内容。继续吗？')) return;
          await replaceWorkspace(state,'恢复本机备份 ' + entry.id);
        } catch(error) { $('gameBackupStatus').textContent = error.message; }
      }));
      row.append(name,actions);
      return row;
    }) : ['暂无本机备份，可点击「立即建立备份」。']));
  } catch(error) { $('gameBackupRows').textContent = error.message; }
}
// 整份恢复前先持久化并备份现状，成功后再切换内存中的工作区。
async function replaceWorkspace(state,reason) {
  if (!writeWorkspace(project,history,activeId,active,$('gameBackupStatus'))) return;
  await disk.flush('恢复前备份');
  if (!writeWorkspace(state.project,state.history,state.activeId,state.active,$('gameBackupStatus'))) return;
  await disk.flush(reason);
  ({project,history,activeId,active} = state);
  $('gameBackupDialog').close();
  renderProjectFields();
  renderBoard();
  location.hash = 'game2d';
  $('gameLibraryStatus').textContent = '工作区已从备份恢复。';
}
$('gameBackups').addEventListener('click',async () => {
  $('gameBackupStatus').textContent = '';
  $('gameBackupDialog').showModal();
  await renderBackups();
});
$('gameCheckpoint').addEventListener('click',async () => {
  try {
    if (!writeWorkspace(project,history,activeId,active,$('gameBackupStatus'))) return;
    await disk.flush('手动备份');
    $('gameBackupStatus').textContent = '已建立本机备份。';
    await renderBackups();
  } catch(error) { $('gameBackupStatus').textContent = error.message; }
});
$('gameWorkspaceImport').addEventListener('click',() => $('gameWorkspaceFile').click());
$('gameWorkspaceFile').addEventListener('change',async () => {
  const file = $('gameWorkspaceFile').files[0];
  $('gameWorkspaceFile').value = '';
  if (!file) return;
  try {
    if (file.size > 64000000) throw Error('请选择 64 MB 以内的完整备份。');
    const data = JSON.parse(await file.text());
    if (data.format !== 'promptflows-workspace' || data.version !== 1) throw Error('请选择完整工作流备份。单个工作流请使用列表中的「导入 JSON」。');
    const state = validateWorkspace(data.state);
    if (!confirm('导入完整备份会替换当前工作区，导入前自动建立本机备份。继续吗？')) return;
    await replaceWorkspace(state,'导入完整备份');
  } catch(error) { $('gameBackupStatus').textContent = error.message; }
});

if (loadError) $('gameLibraryStatus').textContent = loadError;
renderProjectFields();
renderBoard();
function refreshRoute() {
  if (location.hash === '#gameEdit' && !active) {
    location.replace('#game2d');
    return;
  }
  renderHistory();
  $('gameStoragePanel').hidden = !['#gamePage','#game2d','#gameEdit'].includes(location.hash);
  if (location.hash === '#gameEdit') requestAnimationFrame(canvas.restore);
}
window.addEventListener('hashchange',refreshRoute);
refreshRoute();
