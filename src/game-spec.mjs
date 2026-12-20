// 按制作阶段定义参数及人工验收条件，避免抽帧要求混入全局创作设定。
export const directionOrder = 'N,NE,E,SE,S,SW,W,NW';
const select = (key,label,options) => ({key,label,options});
const number = (key,label,min,max,step = 1) => ({key,label,min,max,step});
export const specificationFields = [
  number('width','画格宽度（像素）',1,16384),
  number('height','画格高度（像素）',1,16384),
  number('frames','每方向帧数',1,512),
  number('fps','抽帧采样频率（帧/秒）',1,240,.1),
  number('duration','动作时长（秒）',.01,600,.01),
  select('order','方向排列',[[directionOrder,'N → NE → E → SE → S → SW → W → NW'],
    ['S,SW,W,NW,N,NE,E,SE','S → SW → W → NW → N → NE → E → SE']]),
  number('padding','画格间距（像素）',0,256),
  {key:'naming',label:'命名规则',placeholder:'{asset}_{action}_{direction}_{frame}.png'},
  select('format','最终输出格式',[['png-rgba','PNG RGBA'],['png-rgb','PNG RGB']]),
];
const scopes = {
  concept:[],detail:[],views:[],
  motion:['duration'],
  sheet:['width','height','frames','order','padding','format'],
  frames:['frames','fps','order'],
  alpha:['width','height','format'],
  delivery:['width','height','frames','order','padding','format'],
};
export const projectSpecFields = specificationFields.filter(field => field.key === 'naming');
export const specFieldsFor = type => specificationFields.filter(field => scopes[type]?.includes(field.key));
const fields = new Map(specificationFields.map(field => [field.key,field]));
export const productionStates = [['planned','待外部制作'],['making','制作中'],['returned','已回填产物'],['accepted','已验收']];
export const artifactKinds = [['image','图片'],['video','视频'],['frames','帧目录'],['atlas','图集'],['other','其他文件']];
export const checklistFor = type => {
  const common = [['identity','角色外观、配色与参考一致']];
  if (['motion','sheet','frames','alpha','delivery'].includes(type)) common.push(
    ['directions','八个方向完整']);
  if (['sheet','frames','alpha','delivery'].includes(type)) common.push(
    ['frames','帧数与帧序符合要求']);
  if (['sheet','alpha','delivery'].includes(type)) common.push(['dimensions','画格尺寸与主体位置一致']);
  if (['alpha','delivery'].includes(type)) common.push(['alpha','透明边缘及色污染已检查']);
  if (type === 'delivery') common.push(['naming','命名、间距与输出格式符合交付要求']);
  return common;
};
function chain(project,node) {
  const result = [node];
  let parent = project.nodes.find(item => item.id === node.parent);
  while (parent) {
    result.unshift(parent);
    parent = project.nodes.find(item => item.id === parent.parent);
  }
  return result;
}
export function resolvedSpecs(project,node,includeSelf = true) {
  const resolved = {};
  const origin = {};
  function apply(values,name,allowed) {
    for (const key of allowed) {
      const value = values?.[key];
      if (typeof value === 'string' && value.trim()) {
        resolved[key] = value.trim();
        origin[key] = name;
      }
    }
  }
  apply(project.spec,'项目命名规则',['naming']);
  for (const item of chain(project,node)) {
    if (item === node && !includeSelf) break;
    apply(item.spec,item === node ? '当前节点' : item.id,scopes[item.type] || []);
  }
  const visible = new Set([...scopes[node.type] || [],'naming']);
  return {
    values:Object.fromEntries(Object.entries(resolved).filter(([key]) => visible.has(key))),
    origin:Object.fromEntries(Object.entries(origin).filter(([key]) => visible.has(key))),
  };
}
export function specLines(project,node,hidden = new Set()) {
  const {values} = resolvedSpecs(project,node);
  const specs = specFieldsFor(node.type);
  if (['sheet','frames','alpha','delivery'].includes(node.type)) specs.push(...projectSpecFields);
  return specs.filter(({key}) => values[key] && !hidden.has(key)).map(field => {
    const value = field.options?.find(([key]) => key === values[field.key])?.[1] || values[field.key];
    return field.label + '：' + value;
  });
}
export function validateSpecs(project,node,includeAncestors = true) {
  const errors = [], warnings = [];
  const {values} = resolvedSpecs(project,node);
  const inherited = resolvedSpecs(project,node,false).values;
  for (const field of specFieldsFor(node.type)) {
    const value = values[field.key];
    if (!value) continue;
    if (field.min !== undefined) {
      const numeric = Number(value);
      if (!Number.isFinite(numeric) || numeric < field.min || numeric > field.max ||
          (field.step === 1 && !Number.isInteger(numeric))) {
        errors.push(field.label + '须为 ' + field.min + '–' + field.max + (field.step === 1 ? ' 的整数。' : ' 之间的数值。'));
      }
    }
    if (field.options && !field.options.some(([key]) => key === value)) errors.push(field.label + '的选项无效。');
  }
  for (const key of ['width','height','order']) {
    if (!(node.specOverrides || []).includes(key) && scopes[node.type].includes(key) && node.spec?.[key]?.trim() && inherited[key] &&
        node.spec[key].trim() !== inherited[key] &&
        !(fields.get(key).min !== undefined && Number(node.spec[key]) === Number(inherited[key]))) {
      errors.push(fields.get(key).label + '与上游不一致，请恢复继承、统一源头，或明确允许当前节点覆盖。');
    }
  }
  const requiredByType = {
    concept:[],detail:[],views:[],motion:[],
    frames:['frames','fps','order'],
    sheet:['width','height','frames','order'],
    alpha:['width','height','format'],
    delivery:['width','height','frames','order','padding','format','naming'],
  };
  for (const key of requiredByType[node.type]) {
    if (!values[key]) errors.push('请填写或继承「' + fields.get(key).label + '」。');
  }
  if (node.type === 'motion' && !values.duration) warnings.push('未指定动作时长，请在生成视频前确认。');
  if (['alpha','delivery'].includes(node.type) && values.format === 'png-rgb') errors.push('透明素材交付需要 PNG RGBA。');
  if (['frames','sheet','alpha','delivery'].includes(node.type) && values.naming) {
    if (!['{asset}','{action}','{direction}','{frame}'].every(token => values.naming.includes(token))) {
      errors.push('项目命名规则需要包含 {asset}、{action}、{direction}、{frame}。');
    }
    if (/[<>:"/\\|?*\x00-\x1f]/.test(values.naming)) errors.push('项目命名规则包含文件名不支持的字符。');
  }
  if (includeAncestors) {
    for (const parent of chain(project,node).slice(0,-1)) {
      for (const error of validateSpecs(project,parent,false).errors) errors.push('上游节点 ' + parent.id + '：' + error);
    }
  }
  return {errors:[...new Set(errors)],warnings};
}

// Move previous global fields to the first stage that actually uses them.
export function migrateSpecs(project) {
  if (project.specScope === 2) return;
  for (const node of project.nodes) {
    const previous = [...chain(project,node)].reverse();
    for (const key of scopes[node.type] || []) {
      if (node.spec?.[key]?.trim()) continue;
      const earlier = previous.find(item => item !== node && scopes[item.type]?.includes(key));
      if (earlier) continue;
      const legacy = previous.find(item => item.spec?.[key]?.trim())?.spec[key] || project.spec?.[key];
      if (legacy?.trim()) (node.spec ||= {})[key] = legacy;
    }
    // Keep obsolete values as compatibility data; only scoped fields are displayed and emitted.
  }
  project.specScope = 2;
}
export function artifactLines(node) {
  return (node.production?.items || []).map(item =>
    '外部产物（' + (artifactKinds.find(([key]) => key === item.kind)?.[1] || '文件') + '）：' +
    item.name + '；位置：' + item.location + (item.note ? '；备注：' + item.note : ''));
}
export function productionLabel(node,currentDraft) {
  const state = node.production?.state || 'planned';
  if (state === 'accepted' && node.production.basis !== currentDraft) return '待复核';
  return productionStates.find(([key]) => key === state)?.[1] || '待外部制作';
}
export function productionErrors(project,node,currentDraft) {
  const state = node.production?.state || 'planned';
  const items = node.production?.items || [];
  const errors = [];
  if (['returned','accepted'].includes(state) && !items.length) errors.push('请至少回填一条外部产物。');
  if (state === 'accepted') {
    if (!node.published || node.published.draft !== currentDraft) errors.push('请先确认当前提示词，再验收产物。');
    errors.push(...validateSpecs(project,node).errors);
    if (checklistFor(node.type).some(([key]) => !node.production.checks?.includes(key))) errors.push('请逐项勾选人工验收清单。');
    if (!node.production.review?.trim()) errors.push('请填写验收记录，说明核对结果。');
  }
  return [...new Set(errors)];
}
export function validSpec(value) {
  return value && typeof value === 'object' && !Array.isArray(value) &&
    Object.entries(value).every(([key,text]) => (fields.has(key) || ['loop','anchorX','anchorY'].includes(key)) && typeof text === 'string' && text.length <= 200);
}
export function validProduction(value) {
  return value && typeof value === 'object' && productionStates.some(([key]) => key === value.state) &&
    Array.isArray(value.items) && value.items.length <= 100 && value.items.every(item =>
      item && typeof item.id === 'string' && artifactKinds.some(([key]) => key === item.kind) &&
      ['name','location','note'].every(key => typeof item[key] === 'string' && item[key].length <= 2000) &&
      item.name.trim() && item.location.trim()) &&
    Array.isArray(value.checks) && value.checks.every(item => typeof item === 'string') &&
    typeof value.review === 'string' && value.review.length <= 2000 &&
    (value.basis === undefined || typeof value.basis === 'string');
}
export function defaultSpec(type,object) {
  if (type === 'motion') return {duration:'1'};
  if (type === 'frames') return {frames:object === '奔跑' ? '8' : '6',fps:'8',order:directionOrder};
  if (type === 'sheet') return {width:'64',height:'64',frames:object === '奔跑' ? '8' : '6',
    order:directionOrder,padding:'0',format:'png-rgba'};
  if (type === 'alpha') return {width:'64',height:'64',format:'png-rgba'};
  if (type === 'delivery') return {padding:'0'};
  return {};
}
