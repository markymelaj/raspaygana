'use strict';
function cleanDraft(d){
 const int=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
 const date=v=>typeof v==='string'&&/^2026-12-\d\dT\d\d:\d\d:00-03:00$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(Date.parse(v)-10800000).toISOString().slice(0,16)===v.slice(0,16);
 if(!d||typeof d.name!=='string'||!d.name.trim()||d.name.length>100||d.status!=='draft'||!date(d.startsAt)||!date(d.endsAt)||Date.parse(d.startsAt)>=Date.parse(d.endsAt)||!int(d.claimDays,1,90)||!int(d.deliveryBusinessDays,1,30)||!Array.isArray(d.prizes)||d.prizes.length<1||d.prizes.length>100)throw Error('invalid draft');
 const prizes=d.prizes.map(p=>{if(!p||!int(p.amount,1,1000000)||!int(p.quantity,1,1000)||!date(p.releaseAt)||Date.parse(p.releaseAt)<Date.parse(d.startsAt)||Date.parse(p.releaseAt)>Date.parse(d.endsAt))throw Error('invalid prize');return {amount:p.amount,quantity:p.quantity,releaseAt:p.releaseAt}});
 if(prizes.reduce((n,p)=>n+p.amount*p.quantity,0)>1000000000)throw Error('invalid budget');
 return {name:d.name.trim(),status:'draft',startsAt:d.startsAt,endsAt:d.endsAt,claimDays:d.claimDays,deliveryBusinessDays:d.deliveryBusinessDays,prizes};
}
module.exports={cleanDraft};