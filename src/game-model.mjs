// 工作流领域模型。这里负责图结构、继承、提示词及版本，不操作页面或网络。
import {specLines,validateSpecs,artifactLines,validSpec,validProduction,defaultSpec,migrateSpecs,specFieldsFor} from './game-spec.mjs';
export const stages = [
  ['concept','概念','#2e67bd'], ['detail','细化','#7748af'], ['motion','动作','#147557'],
  ['process','帧处理','#98620e'], ['delivery','交付','#087182'],
];

const field = (key,label,placeholder,options = []) => ({key,label,placeholder,options});
export const assetFields = [
  field('subject','角色标识与设定','例如：R01 海岸巡夜人。标明身份、主色和不可更改的装饰。'),
  field('style','风格基准','例如：16-bit 像素画，青春幻想，海蓝与铜绿色。'),
  field('camera','相机与视角','例如：固定 3/4 俯视；方向按屏幕坐标命名。'),
  field('reference','外部参考','填写定稿图名称、本地相对路径或链接。'),
  field('engine','全局素材要求','例如：统一角色比例，始终保留左肩徽章；所有节点都会引用。'),
];

export const types = {
  concept: {label:'角色概念',stage:'concept',format:'图片提示词',from:[],fields:[
    field('idea','角色设想','角色职业、外观、剪影与道具。'),
    field('pose','设定姿势','例如：放松站立，轮廓完整。',['中性站姿','全身入镜','道具与手分开']),
    field('backdrop','生成背景','优先用平整纯色背景。',['浅灰纯色背景','白色纯色背景','中性纯色背景']),
  ]},
  detail: {label:'细节定稿',stage:'detail',format:'图片提示词',from:['concept'],fields:[
    field('details','需要细化的部位','例如：只细化披风扣、靴子和武器比例。'),
    field('locked','禁止改动','例如：保留面部特征、发色和身体比例。',['锁定角色比例','保留配色与装备','保留剪影']),
    field('reference','定稿参考','外部角色定稿图名称或链接。'),
  ]},
  views: {label:'三视图',stage:'detail',format:'图片提示词',from:['detail'],fields:[
    field('views','视图与姿势','例如：正面、侧面、背面并排，统一比例，无透视。',['正面 / 侧面 / 背面','自然 A 形站姿','对齐脚底基准线']),
    field('layout','排版约束','例如：视图间距一致，纯色背景，无标注文字。'),
  ]},
  motion: {label:'八方动作',stage:'motion',format:'视频提示词',from:['detail','views'],repeat:true,fields:[
    field('action','动作与起止姿势','例如：提灯微微起伏；起止回到警戒站姿。'),
    field('movement','位移与镜头','例如：角色原地运动，固定相机。',['角色原地运动','禁止相机移动']),
    field('timing','节奏与时长','例如：前 0.3 秒预备，0.3–0.7 秒攻击，最后收势。'),
    field('direction','方向与镜像规则','填写朝向与镜像限制。',['固定相机，角色转向','禁止镜像','保留非对称装备']),
  ]},
  sheet: {label:'精灵图直出',stage:'motion',format:'图片提示词',from:['detail','views'],repeat:true,fields:[
    field('grid','画格与排列','例如：8 个朝向各一行，同一动作帧从左至右。'),
    field('timing','关键帧与帧数','例如：6 帧原地奔跑，统一剪影。'),
    field('style','像素边缘','例如：锐利像素边缘，无抗锯齿，无文字。'),
  ]},
  frames: {label:'视频抽帧',stage:'process',format:'处理说明',from:['motion'],repeat:true,fields:[
    field('reference','待处理视频','外部视频名称、链接或路径。'),
    field('sampling','采样规则','填写采样频率、每方向目标帧数和首尾方案。',['保留关键姿势','循环去除重复末帧','按方向分目录']),
    field('names','帧目录与命名','例如：run/N/frame_000.png。'),
  ]},
  alpha: {label:'去底与帧对齐',stage:'process',format:'处理说明',from:['frames','sheet'],repeat:true,fields:[
    field('reference','外部帧或图集','填写外部产物名称或路径。'),
    field('alpha','透明化规则','例如：去除背景，保留半透明边缘和道具。',['保留 RGBA','检查边缘色污染','禁止逐帧自动裁边']),
    field('alignment','画布对齐说明','例如：主体脚底位置一致，保留整件装备，不改变比例。'),
  ]},
  delivery: {label:'精灵图交付',stage:'delivery',format:'处理说明',from:['alpha','frames','sheet'],repeat:true,fields:[
    field('layout','图集与画格','例如：由上到下 N、NE、E、SE、S、SW、W、NW；无缩放。'),
    field('exports','文件与引擎约定','例如：输出 PNG RGBA 及帧索引表；按方向和动作命名。'),
    field('checks','人工验收','例如：检查帧序、边缘污染、主体偏移和缺帧。',['检查 8 个方向','检查帧序与画格对齐','检查透明边缘']),
  ]},
};

export const directions = [
  ['N','北（画面上）'],['NE','东北（画面右上）'],['E','东（画面右）'],['SE','东南（画面右下）'],
  ['S','南（画面下）'],['SW','西南（画面左下）'],['W','西（画面左）'],['NW','西北（画面左上）'],
];

const actions = {
  待机: ['提灯轻微起伏，呼吸节奏平稳。','原地循环，首尾姿势一致。','1 秒一个循环，目标 6 帧。'],
  奔跑: ['双腿交替跨步，披风随步态摆动。','原地循环，足底接触清晰。','完成一个完整步态周期，目标 8 帧。'],
  攻击: ['从警戒姿势蓄力，挥击，再回到警戒。','单次动作，禁止移动相机。','保留预备、命中与收势关键帧。'],
};

const stringMap = value => value && typeof value === 'object' &&
  !Array.isArray(value) && Object.values(value).every(text => typeof text === 'string');
const record = value => value && typeof value === 'object' && !Array.isArray(value);
const ownType = key => Object.hasOwn(types,key);

export function newProject() {
  return {schema:1,specScope:2,name:'2D 角色工作流',asset:{},nodes:[]};
}

export function labelFor(node) {
  return types[node.type].label + (node.object ? ' · ' + node.object : '');
}

export function defaultFields(type, object) {
  if (type === 'motion') {
    const [action,,timing] = Object.hasOwn(actions,object) ? actions[object] : ['','',''];
    return {action,movement:'角色原地运动，固定相机。',timing,direction:'固定相机，角色分别朝向八个屏幕方向；禁止镜像非对称装备。'};
  }
  const defaults = {
    concept:{pose:'全身入镜，中性站姿',backdrop:'中性纯色背景'},
    detail:{locked:'锁定角色比例、配色、发型和装备'},
    views:{views:'正面 / 侧面 / 背面，统一比例与站姿'},
    frames:{sampling:'保留关键姿势，按方向分目录。'},
    alpha:{alpha:'保留 RGBA，检查边缘色污染；禁止逐帧自动裁边。'},
    delivery:{layout:'按 N、NE、E、SE、S、SW、W、NW 排列；帧从左至右。',checks:'检查缺帧、透明边缘、画格对齐与帧序。'},
  };
  return {...defaults[type]};
}

export function candidate(project,type,object,id) {
  if (project.nodes.length >= 120) throw Error('一个工作流最多可创建 120 个节点。');
  if (!ownType(type) || (types[type].repeat && !object.trim())) throw Error('请选择节点类型，并填写动作或素材标识。');
  object = types[type].repeat ? object.trim() : '';
  if (project.nodes.some(node => node.type === type && node.object === object)) {
    throw Error('已有相同类型和素材标识的节点。');
  }
  return {id,type,object,parent:'',spec:defaultSpec(type,object),fields:defaultFields(type,object),general:{},snapshot:null,published:null};
}

// 每个节点只有一个直接上游。先检查环路，再检查阶段和动作标识。
export function connectionError(project,node,parent) {
  if (!parent) return '';
  if (node.id === parent.id) return '节点不能连接到自身。';
  let ancestor = parent;
  while (ancestor) {
    if (ancestor.id === node.id) return '连接会形成环路。';
    ancestor = project.nodes.find(item => item.id === ancestor.parent);
  }
  if (!types[node.type].from.includes(parent.type)) return '这个上游类型与当前步骤不匹配。';
  if (parent.object && node.object && parent.object !== node.object) {
    return '两端的动作或素材标识必须相同。';
  }
  return '';
}

export function connect(project,node,parent) {
  const error = connectionError(project,node,parent);
  if (error) throw Error(error);
  if (node.parent === (parent?.id || '')) return;
  node.parent = parent?.id || '';
  if (parent) node.snapshot = parent.published ? {...parent.published,nodeId:parent.id} : null;
}

export function ancestors(project,node) {
  const byId = new Map(project.nodes.map(item => [item.id,item]));
  const chain = [];
  for (let parent = byId.get(node.parent); parent; parent = byId.get(parent.parent)) chain.unshift(parent);
  return chain;
}

export function upstream(project,node) {
  const chain = ancestors(project,node);
  const parent = chain.at(-1);
  if (!parent) return {blocked:types[node.type].from.length > 0,message:types[node.type].from.length ?
    '缺少上游。请连接后继续。' : '起始节点，可独立确认。'};
  const missing = chain.find(item => !item.published?.text.trim());
  if (missing) return {blocked:true,message:'「' + labelFor(missing) + '」尚无已确认成品。预览已同步其当前内容，确认前请先保存上游。'};
  const dirty = chain.some(item => item.published.draft !== draftKey(project,item));
  return {message:'实时同步「' + labelFor(parent) + '」' + (chain.length > 1 ? '及更早的关联节点' : '') +
    (dirty ? '（包含未确认修改）。' : '。')};
}

// 覆盖按项目 → 祖先 → 当前节点生效。空字符串是显式清空，项目锁定优先。
export function resolvedAssets(project,node,includeSelf = true) {
  const values = {...project.asset};
  const origin = Object.fromEntries(assetFields.filter(({key}) => values[key]?.trim()).map(({key}) => [key,'project']));
  for (const item of [...ancestors(project,node),node]) {
    if (item === node && !includeSelf) break;
    for (const {key} of assetFields) {
      if ((project.assetLocks || []).includes(key)) continue;
      if (Object.hasOwn(item.assetOverrides || {},key)) {
        values[key] = item.assetOverrides[key];
        origin[key] = item === node ? 'current' : item.id;
      }
    }
  }
  return {values,origin};
}

// 通用维度可补充、替换或只继承。每项保留来源供编辑界面解释。
export function resolvedGeneral(project,node,includeSelf = true) {
  const result = Object.create(null);
  for (const item of [...ancestors(project,node),node]) {
    if (item === node && !includeSelf) break;
    const keys = new Set([...Object.keys(item.general),...Object.keys(item.generalModes || {})]);
    for (const key of keys) {
      const mode = item.generalModes?.[key] || 'append';
      if (mode === 'inherit') continue;
      if (mode === 'replace') result[key] = [];
      const value = item.general[key]?.trim();
      if (value && !(result[key] || []).some(entry => entry.value === value)) {
        (result[key] ||= []).push({value,source:item === node ? 'current' : item.id});
      }
    }
  }
  return result;
}

// 对自由文本仅识别常见角度和风格差异，复杂语义仍由用户核对。
export function inheritanceIssues(project,node) {
  const errors = [],warnings = [];
  for (const item of [...ancestors(project,node),node]) {
    for (const key of project.assetLocks || []) {
      if (Object.hasOwn(item.assetOverrides || {},key) && item.assetOverrides[key] !== (project.asset[key] || '')) {
        errors.push('「' + labelFor(item) + '」覆盖了项目锁定项「' + assetFields.find(field => field.key === key).label + '」，请恢复继承。');
      }
    }
  }
  const assets = resolvedAssets(project,node).values;
  const general = resolvedGeneral(project,node);
  const cameraWords = ['俯视','俯拍','平视','仰视','仰拍'];
  const cameraGroup = word => ['俯视','俯拍'].includes(word) ? '俯视' : ['仰视','仰拍'].includes(word) ? '仰视' : '平视';
  const expected = new Set(cameraWords.filter(word => assets.camera?.includes(word)).map(cameraGroup));
  const actual = new Set(cameraWords.filter(word => general.frame?.some(entry => entry.value.includes(word))).map(cameraGroup));
  if (expected.size === 1 && [...actual].some(word => !expected.has(word))) {
    warnings.push('生效相机要求与通用构图中的角度不同，请核对后统一。');
  }
  const styleGroups = [['像素'],['写实','摄影'],['水彩'],['低多边形']];
  const base = styleGroups.findIndex(words => words.some(word => assets.style?.includes(word)));
  const added = styleGroups.findIndex(words => words.some(word => general.style?.some(entry => entry.value.includes(word))));
  if (base >= 0 && added >= 0 && base !== added) warnings.push('生效风格与通用风格词存在不同方向，请核对。');
  return {errors:[...new Set(errors)],warnings};
}

// 对影响产物的输入生成确定性比较值，用于判断提示词和人工验收是否过期。
export function draftKey(project,node) {
  return JSON.stringify([resolvedAssets(project,node).values,project.assetLocks || [],
    resolvedGeneral(project,node),[...ancestors(project,node),node].map(item => [item.id,item.type,item.object,
      types[item.type].fields.map(({key}) => [key,item.fields[key] || '']),
      specLines(project,item),itemArtifacts(item),item.specOverrides || []])]);
}

function itemArtifacts(node) { return node.production?.items || []; }
function localLines(project,node,generalLabels,hideSpec = new Set()) {
  const specific = types[node.type].fields.filter(({key}) => node.fields[key]?.trim())
    .map(({key,label}) => label + '：' + node.fields[key].trim());
  return [...specLines(project,node,hideSpec),...specific,...artifactLines(node)];
}

// 当前步骤已有生效参数时，省略上游同名参数，避免同时输出互相冲突的数值。
export function liveInput(project,node,generalLabels) {
  const currentKeys = new Set(specFieldsFor(node.type).map(field => field.key));
  return ancestors(project,node).flatMap(item => {
    const lines = localLines(project,item,generalLabels,currentKeys);
    return lines.length ? ['【' + labelFor(item) + '】',...lines] : [];
  }).join('\n');
}

export function compose(project,node,generalLabels,direction = null) {
  const type = types[node.type];
  const assets = resolvedAssets(project,node).values;
  const baseline = assetFields.filter(({key}) => assets[key]?.trim()).map(({key,label}) => label + '：' + assets[key].trim());
  const fields = localLines(project,node,generalLabels);
  const general = Object.entries(resolvedGeneral(project,node)).filter(([key]) => Object.hasOwn(generalLabels,key))
    .filter(([,entries]) => entries.length).map(([key,entries]) => generalLabels[key] + '：' + entries.map(entry => entry.value).join('、'));
  const input = liveInput(project,node,generalLabels);
  if (!baseline.length && !fields.length && !input && !general.length) return '';
  const lines = [type.format + ' · ' + labelFor(node),...baseline];
  if (direction) lines.push('角色朝向：' + direction[0] + ' ' + direction[1] + '；保持相机视角和角色设定一致。');
  else if (node.type === 'motion') lines.push('按 N、NE、E、SE、S、SW、W、NW 分别生成，保持相机和角色设定一致。');
  if (type.format === '图片提示词' || type.format === '视频提示词') lines.push('一致性要求：统一美术风格，轮廓清晰，无文字或水印。');
  if (input) lines.push('上游约束：',input,'【当前步骤】');
  return [...lines,...fields,...general].join('\n');
}

function nodeInputs(node) {
  return structuredClone({type:node.type,object:node.object,fields:node.fields,general:node.general,
    generalModes:node.generalModes || {},assetOverrides:node.assetOverrides || {},
    spec:node.spec || {},specOverrides:node.specOverrides || []});
}

export function nodeVersions(node) {
  const versions = [...(node.versions || [])];
  if (node.published && !versions.some(version => version.version === node.published.version)) versions.push(structuredClone(node.published));
  return versions.sort((left,right) => left.version-right.version);
}

// 恢复本节点字段为草稿，保留当前连线、项目要求及历史版本。
export function restoreNodeVersion(node,version) {
  if (!version.input) throw Error('这个旧版本只保存了文本，可以复制内容，无法恢复编辑字段。');
  if (version.input.type !== node.type || version.input.object !== node.object) {
    throw Error('这个版本属于之前的节点类型或素材标识，可复制文本参考。');
  }
  const input = structuredClone(version.input);
  for (const key of ['fields','general','generalModes','assetOverrides','spec','specOverrides']) node[key] = input[key];
}

// 用最长公共子序列比较逐行变化，大文本退化为整段移除与新增以限制内存。
export function diffLines(before,after) {
  const left = before.split('\n'),right = after.split('\n');
  if (left.length*right.length > 1000000) return [
    ...left.map(text => ({kind:'remove',text})),...right.map(text => ({kind:'add',text}))];
  const width = right.length+1;
  const table = new Uint32Array((left.length+1)*width);
  for (let i=left.length-1;i>=0;i--) {
    for (let j=right.length-1;j>=0;j--) table[i*width+j] = left[i] === right[j] ?
      table[(i+1)*width+j+1]+1 : Math.max(table[(i+1)*width+j],table[i*width+j+1]);
  }
  const result = [];
  let i=0,j=0;
  while (i<left.length || j<right.length) {
    if (i<left.length && j<right.length && left[i] === right[j]) {
      result.push({kind:'same',text:left[i++]});
      j++;
    }
    else if (i<left.length && (j===right.length || table[(i+1)*width+j]>=table[i*width+j+1])) result.push({kind:'remove',text:left[i++]});
    else result.push({kind:'add',text:right[j++]});
  }
  return result;
}

// 通过上游、继承和参数校验后发布不可变快照，重复确认相同输入不增加版本。
export function publish(project,node,generalLabels) {
  const dependency = upstream(project,node);
  if (dependency.blocked) throw Error(dependency.message);
  if (node.type === 'concept' && !project.asset.subject?.trim() && !node.fields.idea?.trim() &&
      !node.general.subject?.trim()) throw Error('请先填写角色设想或角色标识。');
  const inheritance = inheritanceIssues(project,node);
  if (inheritance.errors.length) throw Error(inheritance.errors.join('\n'));
  const specification = validateSpecs(project,node);
  if (specification.errors.length) throw Error(specification.errors.join('\n'));
  const text = compose(project,node,generalLabels);
  if (!text) throw Error('填写内容后才能确认。');
  const draft = draftKey(project,node);
  if (node.published?.draft === draft) return node.published;
  const parent = project.nodes.find(item => item.id === node.parent);
  if (parent?.published) node.snapshot = {...parent.published,nodeId:parent.id};
  const versions = nodeVersions(node);
  node.published = {version:Math.max(0,...versions.map(version => version.version)) + 1,text,
    handoff:localLines(project,node,generalLabels).join('\n'),identity:resolvedAssets(project,node).values,draft,
    createdAt:Date.now(),input:nodeInputs(node)};
  node.versions = [...versions,structuredClone(node.published)];
  return node.published;
}

export const templates = [
  ['standard','通用 2D 角色','从角色概念到单个动作交付，6 个节点。'],
  ['full','八方动作完整路线','待机、奔跑、攻击三个分支，共 15 个节点。'],
  ['sheet','精灵图直出','跳过视频抽帧，直接整理图集交付，共 5 个节点。'],
  ['blank','空白画布','从第一个节点开始。'],
];

export function starterRoute(project,makeId,template = 'standard') {
  if (!templates.some(([key]) => key === template)) throw Error('未知的工作流模板。');
  if (template === 'blank') return;
  project.spec = {naming:'{asset}_{action}_{direction}_{frame}.png'};
  function add(type,object,parent,column,row = 0) {
    const node = candidate(project,type,object,makeId());
    node.position = {x:column * 230,y:row * 122};
    node.spec = defaultSpec(type,object);
    if (type === 'motion') {
      node.fields.timing = '';
    }
    connect(project,node,parent);
    project.nodes.push(node);
    return node;
  }
  const detail = add('detail','',add('concept','',null,0),1);
  if (template === 'sheet') {
    const sheet = add('sheet','待机',detail,2);
    add('delivery','待机',add('alpha','待机',sheet,3),4);
    return;
  }
  const full = template === 'full';
  const root = full ? add('views','',detail,2) : detail;
  const first = full ? 3 : 2;
  const keys = full ? Object.keys(actions) : ['待机'];
  keys.forEach((action,row) => {
    const motion = add('motion',action,root,first,row);
    const frames = add('frames',action,motion,first+1,row);
    add('delivery',action,add('alpha',action,frames,first+2,row),first+3,row);
  });
}

function validInputs(input) {
  return record(input) && ownType(input.type) && typeof input.object === 'string' &&
    stringMap(input.fields) && stringMap(input.general) && validSpec(input.spec) &&
    stringMap(input.generalModes) && Object.values(input.generalModes).every(mode => ['inherit','append','replace'].includes(mode)) &&
    stringMap(input.assetOverrides) && Object.keys(input.assetOverrides).every(key => assetFields.some(field => field.key === key)) &&
    Array.isArray(input.specOverrides) && input.specOverrides.every(key => specFieldsFor(input.type).some(field => field.key === key));
}
function validVersion(value, snapshot = false) {
  return value === null || (record(value) && Number.isSafeInteger(value.version) && value.version > 0 &&
    typeof value.text === 'string' && typeof value.handoff === 'string' &&
    stringMap(value.identity) && typeof value.draft === 'string' &&
    (value.createdAt === undefined || Number.isFinite(value.createdAt)) &&
    (value.input === undefined || validInputs(value.input)) &&
    (!snapshot || typeof value.nodeId === 'string'));
}

const coordinate = n => Number.isFinite(n) && Math.abs(n) <= 100000;
const point = value => record(value) && coordinate(value.x) && coordinate(value.y);
const validShortcuts = value => record(value) && Object.values(value).every(words =>
  Array.isArray(words) && words.length <= 50 && words.every(word => typeof word === 'string' && word.length <= 100));

// JSON 导入和本机加载共用此入口，校验完成后再迁移旧版参数。
export function validateProject(project) {
  if (!record(project) || project.schema !== 1 || typeof project.name !== 'string' ||
      !stringMap(project.asset) ||
      (project.assetLocks !== undefined && (!Array.isArray(project.assetLocks) ||
        !project.assetLocks.every(key => assetFields.some(field => field.key === key)))) || (project.spec !== undefined && !validSpec(project.spec)) || !Array.isArray(project.nodes) || project.nodes.length > 120 ||
      (project.view !== undefined && (!point(project.view) || !Number.isFinite(project.view.scale) ||
        project.view.scale < .2 || project.view.scale > 2))) {
    throw Error('工作流文件结构无效。');
  }
  const ids = new Set();
  const signatures = new Set();
  for (const node of project.nodes) {
    if (!record(node) || typeof node.type !== 'string' || !ownType(node.type) || typeof node.id !== 'string' || !node.id ||
        typeof node.object !== 'string' || typeof node.parent !== 'string' || ids.has(node.id) ||
        (types[node.type].repeat ? !node.object.trim() : node.object !== '') ||
        (node.assetOverrides !== undefined && (!stringMap(node.assetOverrides) ||
          !Object.keys(node.assetOverrides).every(key => assetFields.some(field => field.key === key)))) ||
        (node.generalModes !== undefined && (!stringMap(node.generalModes) ||
          !Object.values(node.generalModes).every(mode => ['inherit','append','replace'].includes(mode)))) ||
        (node.specOverrides !== undefined && (!Array.isArray(node.specOverrides) ||
          !node.specOverrides.every(key => specFieldsFor(node.type).some(field => field.key === key)))) ||
        (node.versions !== undefined && (!Array.isArray(node.versions) || !node.versions.every(version => version && validVersion(version)) ||
          new Set(node.versions.map(version => version.version)).size !== node.versions.length)) ||
        (node.spec !== undefined && !validSpec(node.spec)) ||
        (node.production !== undefined && !validProduction(node.production)) ||
        (node.position !== undefined && !point(node.position)) ||
        (node.image !== undefined && (typeof node.image !== 'string' || node.image.length > 360000 ||
          !/^data:image\/(webp|png);base64,[A-Za-z0-9+/]+=*$/.test(node.image))) ||
        (node.shortcuts !== undefined && !validShortcuts(node.shortcuts)) || !stringMap(node.fields) || !stringMap(node.general) ||
        !validVersion(node.published) || !validVersion(node.snapshot,true)) throw Error('节点数据无效。');
    const signature = JSON.stringify([node.type,node.object]);
    if (signatures.has(signature)) throw Error('文件包含重复节点。');
    ids.add(node.id);
    signatures.add(signature);
  }
  for (const node of project.nodes) {
    const walked = new Set([node.id]);
    let parentId = node.parent;
    while (parentId) {
      if (walked.has(parentId)) throw Error('文件中的连线存在环路。');
      walked.add(parentId);
      const parent = project.nodes.find(item => item.id === parentId);
      if (!parent) throw Error('文件中的连线指向不存在的节点。');
      parentId = parent.parent;
    }
    const parent = project.nodes.find(item => item.id === node.parent);
    if (connectionError(project,node,parent)) throw Error('文件包含不匹配的上游节点。');
    if (node.parent && node.snapshot && node.snapshot.nodeId !== node.parent) throw Error('上游快照无效。');
  }
  migrateSpecs(project);
  return project;
}
