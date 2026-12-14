const db = require("../../db");
const auth = require("../../portal-auth");
const portal = require("../../portal-store");

function validDate(value){
  if(!value) return null;
  const d = new Date(value);
  if(Number.isNaN(d.getTime())) throw new auth.PortalError(400, "Invalid valid-until date", "INVALID_DATE");
  return d.toISOString().slice(0,10);
}

function normItems(items){
  const list = Array.isArray(items)?items.slice(0,100):[];
  return list.map((it,i)=>{ const qty=Math.max(0,Number(it.quantity||0)); const unit=Math.max(0,Number(it.unitPrice??it.unit_price??0)); const line=Math.round(qty*unit*100)/100; return { title:auth.clean(it.title,160), description:auth.clean(it.description,1000), quantity:qty, unitPrice:unit, lineTotal:line, sortOrder:i }; }).filter(it=>it.title);
}

async function deliverQuoteEmail(reqRow, version, link, admin, auditId){
  try{
    const client = await portal.getUserById(reqRow.client_id);
    if(!client || !client.email) throw new Error("Client has no email address");
    await require("../../portal-mail").sendUserMail({
      to: client.email,
      subject: `Quote ready: ${reqRow.reference_code}`,
      text: `Hi ${client.full_name||'there'},\n\nYour quote (v${version}) for ${reqRow.reference_code} is ready.\n\nView it here: ${link}\n`,
    });
    return { sent:true, to:client.email };
  }catch(e){
    console.error("[quote] email failed", e && e.message);
    try { await auth.audit("quote", auditId, "send_email_failed", admin.id, {error:e.message}); } catch(_) {}
    return { sent:false, error:e.message || "Email failed" };
  }
}

module.exports = async function handler(req,res){
  try{
    if(req.method === "POST") auth.assertSameOrigin(req);
    await portal.ensureSeedAdmin();
    const admin = await auth.requireAdmin(req);
    const url = new URL(req.url, "http://localhost");
    const id = url.searchParams.get("id");

    if(req.method==="GET"){
      if(id){
        const qid = auth.assertUuid(id, "quote id");
        const data = await portal.getQuoteById(qid);
        if(!data) return auth.sendJson(res,404,{error:"Not found"});
        const reqRow = await portal.getRequestById(data.quote.request_id);
        return auth.sendJson(res,200,{quote:portal.publicQuote(data.quote,data.items,data.messages), request:reqRow?portal.publicRequest(reqRow):null});
      }
      const rows = await db.query(`SELECT q.*, r.reference_code, r.client_id, u.full_name AS client_name, u.email AS client_email FROM portal_quotes q JOIN portal_quote_requests r ON r.id=q.request_id JOIN portal_users u ON u.id=r.client_id ORDER BY q.updated_at DESC LIMIT 200`);
      return auth.sendJson(res,200,{quotes:rows.rows.map(r=>({...portal.publicQuote(r), referenceCode:r.reference_code, clientName:r.client_name, clientEmail:r.client_email}))});
    }

    if(req.method==="POST"){
      const body = await auth.parseJson(req, 512*1024);
      const action = auth.clean(body.action,40);
      if(action === "create"){
        const requestId = auth.assertUuid(body.requestId, "request id");
        const reqRow = await portal.getRequestById(requestId);
        if(!reqRow) return auth.sendJson(res,404,{error:"Request not found"});
        const version = await portal.nextQuoteVersion(requestId);
        const rawItems = normItems(body.items);
        const amount = Math.max(0, Number(String(body.amount ?? body.subtotal ?? '').replace(/,/g,'')) || rawItems.reduce((s,i)=>s+i.lineTotal,0));
        if(!amount) return auth.sendJson(res,400,{error:"Enter a price"});
        const items = rawItems.length ? rawItems : [{title:'Project quote',description:null,quantity:1,unitPrice:amount,lineTotal:amount,sortOrder:0}];
        const subtotal = rawItems.length ? rawItems.reduce((s,i)=>s+i.lineTotal,0) : amount;
        const discountAmount = Math.max(0, Number(String(body.discountAmount ?? 0).replace(/,/g,'')) || 0);
        const total = Math.max(0, Math.round((subtotal-discountAmount)*100)/100);
        const q = await db.query(`INSERT INTO portal_quotes(request_id,version,status,currency,subtotal,discount_label,discount_amount,total,terms,valid_until) VALUES($1,$2,'draft',$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
          [requestId, version, auth.clean(body.currency||'NGN',8), subtotal, auth.clean(body.discountLabel,120)||null, discountAmount, total, auth.clean(body.terms,8000)||null, validDate(body.validUntil)]);
        const quote = q.rows[0];
        for(const it of items){ await db.query(`INSERT INTO portal_quote_line_items(quote_id,title,description,quantity,unit_price,line_total,sort_order) VALUES($1,$2,$3,$4,$5,$6,$7)`,[quote.id,it.title,it.description||null,it.quantity,it.unitPrice,it.lineTotal,it.sortOrder]); }
        await auth.audit("quote", quote.id, "created", admin.id, {requestId, version});
        const wantSend = body.send === true;
        let emailResult = null;
        if (wantSend) {
          if (reqRow.status === "submitted") await portal.recordStatus(requestId, reqRow.status, "in_review", admin.id, `Quote v${version} drafted`);
          await db.query(`UPDATE portal_quotes SET status='sent', sent_at=now(), updated_at=now() WHERE id=$1`, [quote.id]);
          await db.query(`UPDATE portal_quote_requests SET status='quote_sent', updated_at=now() WHERE id=$1`, [requestId]);
          await portal.recordStatus(requestId, reqRow.status, 'quote_sent', admin.id, `Quote v${version} sent`);
          const base = process.env.PORTAL_BASE_URL || process.env.PUBLIC_BASE_URL || 'https://www.kin8ixtechnologies.com.ng';
          const accessToken = await portal.createToken(reqRow.client_id, "request_access", 168);
          const link = `${base}/portal/request?id=${requestId}&accessToken=${accessToken}`;
          await portal.notifyUser(reqRow.client_id, 'quote_sent', `Quote ready: ${reqRow.reference_code}`, `Quote v${version} is ready for review.`, link);
          await auth.audit("quote", quote.id, "created_and_sent", admin.id, {requestId, version});
          emailResult = await deliverQuoteEmail(reqRow, version, link, admin, quote.id);
        } else {
          if (reqRow.status === "submitted") {
            await db.query(`UPDATE portal_quote_requests SET status='in_review', updated_at=now() WHERE id=$1`, [requestId]);
            await portal.recordStatus(requestId, reqRow.status, "in_review", admin.id, `Quote v${version} drafted`);
          }
          await auth.audit("quote", quote.id, "created", admin.id, {requestId, version});
        }
        const data = await portal.getQuoteById(quote.id);
        return auth.sendJson(res,201,{ok:true, emailSent: emailResult ? emailResult.sent : undefined, emailError: emailResult ? emailResult.error : undefined, quote:portal.publicQuote(data.quote,data.items,data.messages)});
      }

      const quoteId = auth.assertUuid(body.quoteId || body.id, "quote id");
      const data = await portal.getQuoteById(quoteId);
      if(!data) return auth.sendJson(res,404,{error:"Quote not found"});
      const quote = data.quote;
      const reqRow = await portal.getRequestById(quote.request_id);
      if(!reqRow) return auth.sendJson(res,404,{error:"Request not found"});

      if(action === "update"){
        if(quote.status !== "draft") return auth.sendJson(res,409,{error:"Only draft quotes can be edited"});
        const rawItems = normItems(body.items);
        const amount = Math.max(0, Number(String(body.amount ?? body.subtotal ?? '').replace(/,/g,'')) || rawItems.reduce((s,i)=>s+i.lineTotal,0));
        if(!amount) return auth.sendJson(res,400,{error:"Enter a price"});
        const items = rawItems.length ? rawItems : [{title:'Project quote',description:null,quantity:1,unitPrice:amount,lineTotal:amount,sortOrder:0}];
        const subtotal = rawItems.length ? rawItems.reduce((s,i)=>s+i.lineTotal,0) : amount;
        const discountAmount = Math.max(0, Number(String(body.discountAmount ?? 0).replace(/,/g,'')) || 0);
        const total = Math.max(0, Math.round((subtotal-discountAmount)*100)/100);
        await db.query(`UPDATE portal_quotes SET currency=$2, subtotal=$3, discount_label=$4, discount_amount=$5, total=$6, terms=$7, valid_until=$8, updated_at=now() WHERE id=$1`,
          [quoteId, auth.clean(body.currency||'NGN',8), subtotal, auth.clean(body.discountLabel,120)||null, discountAmount, total, auth.clean(body.terms,8000)||null, validDate(body.validUntil)]);
        await db.query(`DELETE FROM portal_quote_line_items WHERE quote_id=$1`, [quoteId]);
        for(const it of items){ await db.query(`INSERT INTO portal_quote_line_items(quote_id,title,description,quantity,unit_price,line_total,sort_order) VALUES($1,$2,$3,$4,$5,$6,$7)`,[quoteId,it.title,it.description||null,it.quantity,it.unitPrice,it.lineTotal,it.sortOrder]); }
        await auth.audit("quote", quoteId, "updated", admin.id, {});
        const next = await portal.getQuoteById(quoteId);
        return auth.sendJson(res,200,{ok:true, quote:portal.publicQuote(next.quote,next.items,next.messages)});
      }

      if(action === "send"){
        if(quote.status !== "draft") return auth.sendJson(res,409,{error:"Only draft quotes can be sent"});
        const cur = await portal.getQuoteById(quoteId);
        if(!cur.quote || Number(cur.quote.total||0) <= 0) return auth.sendJson(res,400,{error:"Enter a price before sending"});
        await db.query(`UPDATE portal_quotes SET status='sent', sent_at=now(), updated_at=now() WHERE id=$1`, [quoteId]);
        await db.query(`UPDATE portal_quote_requests SET status='quote_sent', updated_at=now() WHERE id=$1`, [quote.request_id]);
        await portal.recordStatus(quote.request_id, reqRow.status, 'quote_sent', admin.id, `Quote v${quote.version} sent`);
        const base = process.env.PORTAL_BASE_URL || process.env.PUBLIC_BASE_URL || 'https://www.kin8ixtechnologies.com.ng';
        const accessToken = await portal.createToken(reqRow.client_id, "request_access", 168);
        const link = `${base}/portal/request?id=${reqRow.id}&accessToken=${accessToken}`;
        await portal.notifyUser(reqRow.client_id, 'quote_sent', `Quote ready: ${reqRow.reference_code}`, `Quote v${quote.version} is ready for review.`, link);
        await auth.audit("quote", quoteId, "sent", admin.id, {requestId:quote.request_id});
        const emailResult = await deliverQuoteEmail(reqRow, quote.version, link, admin, quoteId);
        const next = await portal.getQuoteById(quoteId);
        return auth.sendJson(res,200,{ok:true, emailSent:emailResult.sent, emailError:emailResult.error, quote:portal.publicQuote(next.quote,next.items,next.messages)});
      }

      if(action === "resend"){
        const base = process.env.PORTAL_BASE_URL || process.env.PUBLIC_BASE_URL || 'https://www.kin8ixtechnologies.com.ng';
        const accessToken = await portal.createToken(reqRow.client_id, "request_access", 168);
        const link = `${base}/portal/request?id=${reqRow.id}&accessToken=${accessToken}`;
        const emailResult = await deliverQuoteEmail(reqRow, quote.version, link, admin, quoteId);
        if(!emailResult.sent) return auth.sendJson(res,502,{error:`Email failed: ${emailResult.error || "unknown error"}`});
        await auth.audit("quote", quoteId, "email_resent", admin.id, {requestId:quote.request_id});
        return auth.sendJson(res,200,{ok:true, emailSent:true});
      }

      if(action === "message"){
        const message = auth.clean(body.message, 4000);
        if(!message) return auth.sendJson(res,400,{error:"Message is required"});
        await db.query(`INSERT INTO portal_quote_messages(quote_id,author_id,body) VALUES($1,$2,$3)`, [quoteId, admin.id, message]);
        await portal.notifyUser(reqRow.client_id, 'quote_message', `New message: ${reqRow.reference_code}`, message.slice(0,140), `/portal/request?id=${reqRow.id}`);
        await auth.audit("quote", quoteId, "message_sent", admin.id, {requestId:reqRow.id});
        const next = await portal.getQuoteById(quoteId);
        return auth.sendJson(res,200,{ok:true, quote:portal.publicQuote(next.quote,next.items,next.messages)});
      }

      if(action === "revise"){
        const cur = await portal.getQuoteById(quoteId);
        const version = await portal.nextQuoteVersion(quote.request_id);
        const items = normItems(body.items && body.items.length ? body.items : cur.items);
        if(!items.length) return auth.sendJson(res,400,{error:"Line items required"});
        const subtotal = items.reduce((s,i)=>s+i.lineTotal,0);
        const discountAmount = Math.max(0, Number(body.discountAmount ?? cur.quote.discount_amount ?? 0));
        const total = Math.max(0, Math.round((subtotal-discountAmount)*100)/100);
        await db.query(`UPDATE portal_quotes SET status='superseded', updated_at=now() WHERE id=$1 AND status IN ('sent','draft','declined','accepted')`, [quoteId]);
        const q = await db.query(`INSERT INTO portal_quotes(request_id,version,status,currency,subtotal,discount_label,discount_amount,total,terms,valid_until) VALUES($1,$2,'draft',$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
          [quote.request_id, version, auth.clean(body.currency||cur.quote.currency||'NGN',8), subtotal, auth.clean(body.discountLabel ?? cur.quote.discount_label ?? '',120)||null, discountAmount, total, auth.clean(body.terms ?? cur.quote.terms ?? '',8000)||null, validDate(body.validUntil ?? cur.quote.valid_until ?? null)]);
        const nq = q.rows[0];
        for(const it of items){ await db.query(`INSERT INTO portal_quote_line_items(quote_id,title,description,quantity,unit_price,line_total,sort_order) VALUES($1,$2,$3,$4,$5,$6,$7)`,[nq.id,it.title,it.description||null,it.quantity,it.unitPrice,it.lineTotal,it.sortOrder]); }
        if(body.counterMessageId) await db.query(`UPDATE portal_quote_messages SET counter_status='superseded' WHERE id=$1 AND quote_id=$2 AND kind='counter_offer'`, [auth.assertUuid(body.counterMessageId,"counter message id"), quoteId]);
        await auth.audit("quote", nq.id, "revised_from", admin.id, {fromQuoteId:quoteId});
        const next = await portal.getQuoteById(nq.id);
        return auth.sendJson(res,201,{ok:true, quote:portal.publicQuote(next.quote,next.items,next.messages)});
      }

      if(action === "accept_counter"){
        const counterMessageId = auth.assertUuid(body.counterMessageId, "counter message id");
        const msg = await db.query(`SELECT * FROM portal_quote_messages WHERE id=$1 AND quote_id=$2 AND kind='counter_offer'`, [counterMessageId, quoteId]);
        const counter = msg.rows[0];
        if(!counter) return auth.sendJson(res,404,{error:"Counter offer not found"});
        if(counter.counter_status && counter.counter_status !== 'pending') return auth.sendJson(res,409,{error:"Counter offer already handled"});
        const cur = await portal.getQuoteById(quoteId);
        const version = await portal.nextQuoteVersion(quote.request_id);
        const amount = Math.max(0, Number(counter.amount||0));
        const currency = auth.clean(counter.currency || cur.quote.currency || 'NGN', 8) || 'NGN';
        await db.query(`UPDATE portal_quotes SET status='superseded', updated_at=now() WHERE id=$1 AND status IN ('sent','draft','declined','accepted')`, [quoteId]);
        const q = await db.query(`INSERT INTO portal_quotes(request_id,version,status,currency,subtotal,discount_label,discount_amount,total,terms,valid_until,sent_at,responded_at,responded_by) VALUES($1,$2,'accepted',$3,$4,$5,$6,$7,$8,$9,now(),now(),$10) RETURNING *`,
          [quote.request_id, version, currency, amount, 'Agreed counter offer', 0, amount, auth.clean(cur.quote.terms||'',8000)||null, validDate(cur.quote.valid_until || null), admin.id]);
        const nq = q.rows[0];
        await db.query(`INSERT INTO portal_quote_line_items(quote_id,title,description,quantity,unit_price,line_total,sort_order) VALUES($1,$2,$3,$4,$5,$6,0)`, [nq.id,'Agreed amount', `Accepted client counter offer from quote v${quote.version}`, 1, amount, amount]);
        await db.query(`UPDATE portal_quote_messages SET counter_status='accepted' WHERE id=$1`, [counterMessageId]);
        await db.query(`UPDATE portal_quote_requests SET status='accepted', updated_at=now() WHERE id=$1`, [reqRow.id]);
        await portal.recordStatus(reqRow.id, reqRow.status, 'accepted', admin.id, `Admin accepted counter offer ${currency} ${amount}`);
        const existingProject = await db.query(`SELECT id FROM portal_projects WHERE quote_id=$1 OR request_id=$2 LIMIT 1`, [nq.id, reqRow.id]);
        if(!existingProject.rows[0]){
          const pname = `${reqRow.reference_code} ${reqRow.website_type}`.slice(0,160);
          const created = await db.query(`INSERT INTO portal_projects(client_id,request_id,quote_id,name,website_type,status) VALUES($1,$2,$3,$4,$5,'not_started') RETURNING id`, [reqRow.client_id, reqRow.id, nq.id, pname, reqRow.website_type]);
          await portal.notifyUser(reqRow.client_id, "project_created", "Project created", `${pname} is now in your portal.`, `/portal/projects?id=${created.rows[0].id}`);
        }
        await portal.notifyUser(reqRow.client_id, 'quote_counter_accepted', `Counter offer accepted: ${reqRow.reference_code}`, `Your counter offer of ${currency} ${amount} was accepted.`, `/portal/request?id=${reqRow.id}`);
        await auth.audit("quote", nq.id, "counter_accepted", admin.id, {fromQuoteId:quoteId,counterMessageId,amount,currency});
        const next = await portal.getQuoteById(nq.id);
        return auth.sendJson(res,200,{ok:true, quote:portal.publicQuote(next.quote,next.items,next.messages)});
      }

      return auth.sendJson(res,400,{error:"Unsupported action"});
    }

    return auth.sendJson(res,405,{error:"Method not allowed"});
  }catch(err){
    if(err instanceof auth.PortalError) return auth.sendJson(res, err.status, {error:err.message, code:err.code});
    return auth.sendJson(res,500,{error:err.message||"Server error"});
  }
};