'use strict';
const {cleanDraft}=require('./campaign-validation');
const {connect}=require('./neon-db');
function makeCampaignStore(sql){
 async function get(){const rows=await sql`select config,revision from ryg.campaign_drafts where id=1`;if(rows.length!==1)throw Error('missing draft');return rows[0]}
 async function save(input,revision){const config=cleanDraft(input);if(!Number.isSafeInteger(revision)||revision<0)throw Error('invalid revision');const rows=await sql`update ryg.campaign_drafts set config=${JSON.stringify(config)}::jsonb,revision=revision+1 where id=1 and revision=${revision} returning config,revision`;return rows.length===1?rows[0]:null}
 return {get,save};
}
function fromEnvironment(env=process.env){
 return makeCampaignStore(connect(env.RYG_CAMPAIGN_DATABASE_URL,'ryg_campaign_runtime'));
}
module.exports={makeCampaignStore,fromEnvironment};
