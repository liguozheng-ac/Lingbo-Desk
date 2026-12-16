const routes = [
  ['/workspace','工作台','◫'], ['/hub','任务中心','◈'], ['/teams','文件团队','◇'], ['/agents','智能体中心','◎'],
  ['/characters','角色中心','♡'], ['/system','系统中心','◉'],
  ['/skills','Skills','✧'], ['/','设置','⚙'],
];

export function workbenchPage(template, path, fields) {
  const sidebar=path==='/workspace';
  const links=routes.map(([href,label,icon])=>{
    const active=href===path;
    if(active&&!sidebar)return '<strong aria-current="page">'+label+'</strong>';
    return '<a href="'+href+'"'+(active?' class="selected" aria-current="page"':'')+'>'+(sidebar?icon+'　':'')+label+'</a>';
  });
  const nav='<nav aria-label="工作台导航" class="'+(sidebar?'nav':'tabs')+'">'+links.join('')+'</nav>';
  return template.replace('<!--lingbo-nav-->',nav).replace('<!--skill-fields-->',()=>fields);
}
