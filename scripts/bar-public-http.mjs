import { lookup } from "node:dns/promises";
import { BlockList,isIP } from "node:net";
import { request as httpsRequest } from "node:https";
import { request as httpRequest } from "node:http";
import { Readable } from "node:stream";

const denied=new BlockList();
for(const [address,prefix] of [["0.0.0.0",8],["10.0.0.0",8],["100.64.0.0",10],["127.0.0.0",8],["169.254.0.0",16],["172.16.0.0",12],["192.0.0.0",24],["192.0.2.0",24],["192.88.99.0",24],["192.168.0.0",16],["198.18.0.0",15],["198.51.100.0",24],["203.0.113.0",24],["224.0.0.0",4],["240.0.0.0",4]])denied.addSubnet(address,prefix,"ipv4");

export function publicIPv4(address){
  return typeof address==="string"&&isIP(address)===4&&!denied.check(address,"ipv4");
}
export async function pinnedPublicAddress(host,resolve=lookup){
  if(typeof host!=="string"||isIP(host)||!host.includes("."))throw new Error("Public DNS hostname required");
  const addresses=await resolve(host,{family:4,all:true});
  if(!Array.isArray(addresses)||!addresses.length||addresses.some(row=>row.family!==4||!publicIPv4(row.address)))
    throw new Error("Non-public or unsupported DNS address blocked");
  return addresses[0].address;
}

// Native requests do not follow redirects. The DNS result is pinned at the
// actual socket lookup, not merely checked before a second DNS resolution.
// Deliberately IPv4-only: fail closed rather than mishandle mapped IPv6.
export async function directPublicFetch(resource,options={},deps={}){
  const url=new URL(resource instanceof URL?resource.href:typeof resource==="string"?resource:resource.url);
  if(!["https:","http:"].includes(url.protocol)||url.username||url.password||
    (url.port&&url.port!==(url.protocol==="https:"?"443":"80"))||options.redirect!=="manual"||
    (options.method??"GET").toUpperCase()!=="GET")throw new Error("Unsafe direct HTTP request");
  const signal=options.signal??AbortSignal.timeout(20000);
  signal.throwIfAborted();
  const address=await pinnedPublicAddress(url.hostname,deps.lookup);
  signal.throwIfAborted();
  const headers=new Headers(options.headers);
  // No arbitrary headers or cookies/credentials can be forwarded.
  const outbound={"User-Agent":headers.get("user-agent")??"BAR-Headless","Accept":headers.get("accept")??"text/html,text/plain;q=0.9","Accept-Encoding":"identity"};
  const request=deps.request??(url.protocol==="https:"?httpsRequest:httpRequest);
  return new Promise((resolve,reject)=>{
    const req=request(url,{method:"GET",headers:outbound,signal,agent:false,family:4,autoSelectFamily:false,
      lookup(host,opts,cb){
        if(host!==url.hostname){cb(new Error("Unexpected socket hostname"));return;}
        if(opts.all)cb(null,[{address,family:4}]);else cb(null,address,4);
      }},res=>{
      const status=res.statusCode??500;
      const headers=new Headers();
      for(const [key,value] of Object.entries(res.headers))if(value!==undefined){
        if(Array.isArray(value))for(const item of value)headers.append(key,item);
        else headers.set(key,String(value));
      }
      if(status<200||status>599){res.destroy();reject(new Error("Unsupported HTTP status"));return;}
      if(status>=300&&status<400||status===204||status===205){
        res.destroy();resolve(new Response(null,{status,headers}));return;
      }
      const encoding=headers.get("content-encoding");
      if(encoding&&encoding.toLowerCase()!=="identity"){res.destroy();reject(new Error("Unexpected content encoding; direct collection stopped"));return;}
      resolve(new Response(Readable.toWeb(res),{status,headers}));
    });
    req.on("error",reject);
    req.end();
  });
}
