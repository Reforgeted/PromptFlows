export function modulesFor(spec,type) {
  return [{...spec.style,key:'style',scope:'style'},...spec.types[type].modules.map(module => ({
    ...module,scope:type + '.' + module.key,
  }))];
}

export function newArtworkProject() {
  return {schema:1,name:'原画创作工作流',nodes:[],edges:[],globalStyle:null};
}

export function newArtworkNode(spec,terms,type,name,id,position,globalStyle = null) {
  const fields = Object.fromEntries(modulesFor(spec,type).map(module => [module.key,{
    zh:'',en:'',terms:[],
  }]));
  if (globalStyle) fields.style = {zh:"",en:"",terms:[termSnapshot(globalStyle)]};
  return {id,type,name,position,fields};
}

export function termSnapshot({id,zh,en}) { return {id,zh,en}; }

export function fieldText(value,language) {
  if (!value) return '';
  return [...value.terms.map(term => term[language]),value[language].trim()]
    .filter(Boolean).join(language === 'zh' ? '；' : ', ');
}

export function moduleText(node,key,language) {
  return fieldText(node.fields[key],language);
}

export function polarityField(node,key,polarity) {
  const field = node.fields[key];
  return (key === 'negative' ? polarity === 'negative' : polarity === 'positive') ? field : field.opposite;
}

export function copyReady(spec,node) {
  return modulesFor(spec,node.type).slice(0,2).every(module =>
    ['zh','en'].every(language => fieldText(polarityField(node,module.key,'positive'),language)));
}

export function styleKey(node) {
  const zh = moduleText(node,'style','zh'), en = moduleText(node,'style','en');
  return zh && en ? JSON.stringify([zh,en]) : '';
}

export function missingModules(spec,node) {
  return modulesFor(spec,node.type).filter(module => module.required &&
    (!moduleText(node,module.key,'zh') || !moduleText(node,module.key,'en')));
}

export function connectionError(project,from,to) {
  if (!from || !to) return '节点不存在。';
  if (from.id === to.id) return '节点不能连接到自身。';
  if (project.edges.some(edge => (edge.from === from.id && edge.to === to.id) ||
      (edge.from === to.id && edge.to === from.id))) return '两端已建立连线。';
  if (!styleKey(from) || !styleKey(to)) return '请先为两端选择完整的中英文画风锚点。';
  if (styleKey(from) !== styleKey(to)) return '画风锚点不一致，无法连线。请先统一画风。';
  return '';
}

export function styleEditError(project,node) {
  for (const edge of project.edges) {
    const otherId = edge.from === node.id ? edge.to : edge.to === node.id ? edge.from : null;
    if (!otherId) continue;
    const other = project.nodes.find(item => item.id === otherId);
    if (!styleKey(node) || styleKey(node) !== styleKey(other)) return `与「${other.name}」的画风不一致，请先断开相关连线。`;
  }
  return '';
}

export function composeArtwork(spec,node,language) {
  const modules = modulesFor(spec,node.type);
  const blocks = polarity => modules.map(module => ({
    label:module.label,
    text:fieldText(polarityField(node,module.key,polarity),language),
  })).filter(block => block.text);
  const positiveBlocks = blocks('positive'), negativeBlocks = blocks('negative');
  const separator = language === 'zh' ? '。\n' : ',\n';
  const positive = positiveBlocks.map(block => block.text).join(separator);
  const negative = negativeBlocks.map(block => block.text).join(separator);
  const section = (label,items) => items.length ? label+'\n'+items.map(block => block.label+'：'+block.text).join('\n') : '';
  return {positive,negative,combined:[positive,negative && (language === 'zh' ? '禁止：' : 'Negative prompt: ') + negative].filter(Boolean).join('\n\n'),
    classified:[section('正向提示词',positiveBlocks),section('负向提示词',negativeBlocks)].filter(Boolean).join('\n\n')};
}
