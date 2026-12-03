const db = require("../db");
const auth = require("../portal-auth");
const portal = require("../portal-store");

module.exports = async function handler(req,res){
  try{
    if(req.method === "POST") auth.assertSameOrigin(req);
    await portal.ensureSeedAdmin();
    const url = new URL(req.url, "http://localhost");
    const id = url.searchParams.get("id");
    const requestId = url.searchParams.get("requestId");
    const accessToken = url.searchParams.get("accessToken") || "";
    let user = await auth.readSession(req);
    if(!user && accessToken){
      const uid = await portal.getTokenUser("request_access", accessToken);
      if(uid) user = await portal.getUserById(uid);
    }

    if(req.method==="GET"){
      if(!user) return auth.sendJson(res,401,{error:"Authentication required"});
      if(id){
        const qid = auth.assertUuid(id, "quote id");
        const data = await portal.getQuoteById(qid);
        if(!data) return auth.sendJson(res,404,{error:"Not found"});
        const reqRow = await portal.getRequestById(data.quote.request_id);
        if(!reqRow) return auth.sendJson(res,404,{error:"Not found"});
        auth.assertOwner(user, reqRow.client_id);
        if(user.role !== 'admin' && data.quote.status === 'draft') return auth.sendJson(res,404,{error:"Not found"});
        return auth.sendJson(res,200,{quote:portal.publicQuote(data.quote,data.items,data.messages), request:portal.publicRequest(reqRow)});
      }
      if(requestId){
        const rid = auth.assertUuid(requestId, "request id");
        const reqRow = await portal.getRequestById(rid);
        if(!reqRow) return auth.sendJson(res,404,{error:"Not found"});
        auth.assertOwner(user, reqRow.client_id);
        const q = await db.query(`SELECT * FROM portal_quotes WHERE request_id=$1 ORDER BY version DESC, created_at DESC`, [rid]);
        const out=[];
        for(const row of q.rows){ if(user.role!=='admin' && row.status==='draft') continue; const d=await portal.getQuoteById(row.id); out.push(portal.publicQuote(d.quote,d.items,d.messages)); }
        return auth.sendJson(res,200,{quotes:out});
      }
      return auth.sendJson(res,400,{error:"id or requestId required"});
    }

    if(req.method==="POST"){
      const body = await auth.parseJson(req, 64*1024);
      if(!user && body.accessToken){
        const uid = await portal.getTokenUser("request_access", String(body.accessToken));
        if(uid) user = await portal.getUserById(uid);
      }
      if(!user) return auth.sendJson(res,401,{error:"Authentication required"});
      const quoteId = auth.assertUuid(body.quoteId || body.id, "quote id");
      const action = auth.clean(body.action,40);
      const data = await portal.getQuoteById(quoteId);
      if(!data) return auth.sendJson(res,404,{error:"Not found"});
      const reqRow = await portal.getRequestById(data.quote.request_id);
      if(!reqRow) return auth.sendJson(res,404,{error:"Not found"});
      auth.assertOwner(user, reqRow.client_id);
      const quote = data.quote;
      if(quote.status !== 'sent') return auth.sendJson(res,409,{error:"Only sent quotes can be responded to"});

      if(action === 'accept'){
        await db.query(`UPDATE portal_quotes SET status='accepted', responded_at=now(), responded_by=$2, updated_at=now() WHERE id=$1`, [quoteId, user.id]);
        await db.query(`UPDATE portal_quote_requests SET status='accepted', updated_at=now() WHERE id=$1`, [reqRow.id]);
        await portal.recordStatus(reqRow.id, reqRow.status, 'accepted', user.id, `Client accepted quote v${quote.version}`);
        const existingProject = await db.query(`SELECT id FROM portal_projects WHERE quote_id=$1 LIMIT 1`, [quoteId]);
        if(!existingProject.rows[0]){
          const pname = `${reqRow.reference_code} ${reqRow.website_type}`.slice(0,160);
          const created = await db.query(`INSERT INTO portal_projects(client_id,request_id,quote_id,name,website_type,status) VALUES($1,$2,$3,$4,$5,'not_started') RETURNING id`, [reqRow.client_id, reqRow.id, quoteId, pname, reqRow.website_type]);
          await portal.notifyUser(reqRow.client_id, "project_created", "Project created", `${pname} is now in your portal.`, `/portal/projects?id=${created.rows[0].id}`);
        }
        await auth.audit('quote', quoteId, 'accepted', user.id, {requestId:reqRow.id});
        const admins = await db.query(`SELECT id,email,full_name FROM portal_users WHERE role='admin' AND is_active=true`);
        for(const a of admins.rows){ await portal.notifyUser(a.id,'quote_accepted',`Quote accepted: ${reqRow.reference_code}`, `${user.full_name||user.email} accepted quote v${quote.version}.`, `/portal/admin?id=${reqRow.id}`); }
        const next = await portal.getQuoteById(quoteId);
        return auth.sendJson(res,200,{ok:true, quote:portal.publicQuote(next.quote,next.items,next.messages)});
      }

      if(action === 'decline'){
        await db.query(`UPDATE portal_quotes SET status='declined', responded_at=now(), responded_by=$2, updated_at=now() WHERE id=$1`, [quoteId, user.id]);
        await db.query(`UPDATE portal_quote_requests SET status='declined', updated_at=now() WHERE id=$1`, [reqRow.id]);
        await portal.recordStatus(reqRow.id, reqRow.status, 'declined', user.id, auth.clean(body.reason,1000)||`Client declined quote v${quote.version}`);
        if(body.reason) await db.query(`INSERT INTO portal_quote_messages(quote_id,author_id,body) VALUES($1,$2,$3)`, [quoteId, user.id, `[Decline reason] ${auth.clean(body.reason,2000)}`]);
        await auth.audit('quote', quoteId, 'declined', user.id, {requestId:reqRow.id});
        const admins = await db.query(`SELECT id FROM portal_users WHERE role='admin' AND is_active=true`);
        for(const a of admins.rows){ await portal.notifyUser(a.id,'quote_declined',`Quote declined: ${reqRow.reference_code}`, `${user.full_name||user.email} declined quote v${quote.version}.`, `/portal/admin?id=${reqRow.id}`); }
        const next = await portal.getQuoteById(quoteId);
        return auth.sendJson(res,200,{ok:true, quote:portal.publicQuote(next.quote,next.items,next.messages)});
      }

      if(action === 'request_changes'){
        const message = auth.clean(body.message, 4000);
        if(!message) return auth.sendJson(res,400,{error:'Message is required'});
        await db.query(`INSERT INTO portal_quote_messages(quote_id,author_id,body,kind) VALUES($1,$2,$3,'message')`, [quoteId, user.id, message]);
        await db.query(`UPDATE portal_quote_requests SET status='changes_requested', updated_at=now() WHERE id=$1`, [reqRow.id]);
        await portal.recordStatus(reqRow.id, reqRow.status, 'changes_requested', user.id, `Client requested changes on quote v${quote.version}`);
        await auth.audit('quote', quoteId, 'changes_requested', user.id, {requestId:reqRow.id});
        const admins = await db.query(`SELECT id,email,full_name FROM portal_users WHERE role='admin' AND is_active=true`);
        for(const a of admins.rows){ await portal.notifyUser(a.id,'quote_changes_requested',`Quote changes requested: ${reqRow.reference_code}`, `${user.full_name||user.email}: ${message.slice(0,140)}`, `/portal/admin?id=${reqRow.id}`); }
        const next = await portal.getQuoteById(quoteId);
        return auth.sendJson(res,200,{ok:true, quote:portal.publicQuote(next.quote,next.items,next.messages)});
      }

      if(action === 'counter_offer'){
        const amount = Math.max(0, Number(String(body.amount ?? '').replace(/,/g,'')));
        if(!amount) return auth.sendJson(res,400,{error:'Counter offer amount is required'});
        const message = auth.clean(body.message, 4000);
        const currency = auth.clean(body.currency || quote.currency || 'NGN', 8) || 'NGN';
        await db.query(`INSERT INTO portal_quote_messages(quote_id,author_id,body,kind,amount,currency,counter_status) VALUES($1,$2,$3,'counter_offer',$4,$5,'pending')`, [quoteId, user.id, message || `Counter offer: ${currency} ${amount}`, amount, currency]);
        await db.query(`UPDATE portal_quote_requests SET status='counter_offered', updated_at=now() WHERE id=$1`, [reqRow.id]);
        await portal.recordStatus(reqRow.id, reqRow.status, 'counter_offered', user.id, `Client counter offer ${currency} ${amount} on quote v${quote.version}`);
        await auth.audit('quote', quoteId, 'counter_offered', user.id, {requestId:reqRow.id, amount, currency});
        const admins = await db.query(`SELECT id FROM portal_users WHERE role='admin' AND is_active=true`);
        for(const a of admins.rows){ await portal.notifyUser(a.id,'quote_counter_offer',`Counter offer: ${reqRow.reference_code}`, `${user.full_name||user.email} offered ${currency} ${amount}.`, `/portal/admin?id=${reqRow.id}`); }
        const next = await portal.getQuoteById(quoteId);
        return auth.sendJson(res,200,{ok:true, quote:portal.publicQuote(next.quote,next.items,next.messages)});
      }

      return auth.sendJson(res,400,{error:'Unsupported action'});
    }
    return auth.sendJson(res,405,{error:'Method not allowed'});
  }catch(err){
    if(err instanceof auth.PortalError) return auth.sendJson(res, err.status, {error:err.message, code:err.code});
    return auth.sendJson(res,500,{error:err.message||'Server error'});
  }
};
