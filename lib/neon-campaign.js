'use strict';
const {cleanDraft}=require('./campaign-validation');
function makeCampaignStore(sql){
 async function get(){const rows=await sql`select config,revision from ryg.campaign_drafts where id=1`;if(rows.length!==1)throw Error('missing draft');return rows[0]}
 async function save(input,revision){const config=cleanDraft(input);if(!Number.isSafeInteger(revision)||revision<0)throw Error('invalid revision');const rows=await sql`update ryg.campaign_drafts set config=${JSON.stringify(config)}::jsonb,revision=revision+1 where id=1 and revision=${revision} returning config,revision`;return rows.length===1?rows[0]:null}
 return {get,save};
}
function fromEnvironment(env=process.env){
 if(!env.DATABASE_URL)throw Error('database unavailable');
 const url=new URL(env.DATABASE_URL);if(!['postgresql:','postgres:'].includes(url.protocol)||decodeURIComponent(url.pathname.slice(1))!=='raspaygana')throw Error('dedicated database required');
 const {neon}=require('@neondatabase/serverless');return makeCampaignStore(neon(env.DATABASE_URL));
}
module.exports={makeCampaignStore,fromEnvironment};