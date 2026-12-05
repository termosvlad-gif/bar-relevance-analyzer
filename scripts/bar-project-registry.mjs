const projects=[
 {id:"autoturkey",label:"АвтоТурция",host:"arenda-avto-turciya.ru",mode:"wp-existing-city",blockProfile:"avtoturkey-city-v5",available:true},
 {id:"autothailand",label:"АвтоТаиланд",host:"arenda-avto-tailand.ru",available:false},
 {id:"vc",label:"VC.ru / Состав",available:false}
];
export const publicProjects=()=>projects.map(p=>({...p}));
export function resolveProject(projectId,target){
 const p=projects.find(x=>x.id===projectId&&x.available);
 if(!p)throw Error("Unsupported project mode");
 const url=new URL(target);
 if(url.protocol!=="https:"||url.hostname!==p.host||url.port||url.username||url.password||url.search||url.hash||!/^\/city\/[a-z0-9-]+\/$/.test(url.pathname)||url.href!==target)throw Error("Exact supported city URL required");
 return {...p,target:url.href};
}
