// Calendar API v2: compatible with the original 2026 frontend, year-scoped and atomic.
const MIN_YEAR = 2026, MAX_YEAR = 2100;
const headers = {
  'Access-Control-Allow-Origin': '*', // preserve the existing deployment's access policy
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
};
const json = (data, status=200) => new Response(JSON.stringify(data), {status, headers});
class HttpError extends Error { constructor(status, message){super(message);this.status=status;} }
function yearOf(value, fallback=null){
  if ((value===null || value===undefined) && fallback!==null) return fallback;
  if (!/^\d{4}$/.test(String(value))) throw new HttpError(400,'Año inválido');
  const n=Number(value); if(n<MIN_YEAR || n>MAX_YEAR) throw new HttpError(400,'Año fuera de rango');return n;
}
function validDate(value, year){
  if(typeof value!=='string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || Number(value.slice(0,4))!==year) return false;
  const d=new Date(`${value}T00:00:00Z`);return !Number.isNaN(d.getTime()) && d.toISOString().slice(0,10)===value;
}
function dateList(value,year,field){
  if(!Array.isArray(value) || value.length>366 || value.some(v=>!validDate(v,year))) throw new HttpError(400,`${field}: fechas inválidas para ${year}`);
  return [...new Set(value)].sort();
}
async function readCalendar(db,year){
  const row=await db.prepare('SELECT year, company_days, agus_days, neal_days, updated_at FROM calendars WHERE year = ?').bind(year).first();
  if(!row && year===2026) throw new HttpError(404,'Calendario histórico no encontrado');
  return {apiVersion:2, year, exists:!!row, companyDays:row?JSON.parse(row.company_days||'[]'):[], agus:row?JSON.parse(row.agus_days||'[]'):[], neal:row?JSON.parse(row.neal_days||'[]'):[], updatedAt:row?.updated_at??null};
}
async function mutateDates(db,data){
  const year=yearOf(data.year);const person=data.person;if(!['agus','neal'].includes(person)) throw new HttpError(400,'Persona inválida');
  const add=dateList(data.add,year,'Añadir'), remove=dateList(data.remove,year,'Quitar');
  if(add.some(d=>remove.includes(d))) throw new HttpError(400,'Una fecha no puede añadirse y quitarse a la vez');
  if(!add.length&&!remove.length)return readCalendar(db,year);
  const col=person==='agus'?'agus_days':'neal_days'; // only a hard-coded identifier, never user-interpolated
  const now=new Date().toISOString();
  // One transaction: initialize only the new year and then update only the named person's dates.
  // json_each works on the current database value, so parallel clients don't overwrite each other's changes.
  const statements=[];
  if(year>2026)statements.push(db.prepare(`INSERT INTO calendars(year,company_days,agus_days,neal_days,updated_at) VALUES (?, '[]', '[]', '[]', ?) ON CONFLICT(year) DO NOTHING`).bind(year,now));
  statements.push(db.prepare(`UPDATE calendars SET ${col} = (
      SELECT COALESCE(json_group_array(value),'[]') FROM (
        SELECT value FROM json_each(COALESCE(${col},'[]'))
          WHERE value NOT IN (SELECT value FROM json_each(?))
             OR value IN (SELECT value FROM json_each(COALESCE(company_days,'[]')))
        UNION
        SELECT value FROM json_each(?)
          WHERE value NOT IN (SELECT value FROM json_each(COALESCE(company_days,'[]')))
        ORDER BY value
      )
    ), updated_at = ? WHERE year = ?`).bind(JSON.stringify(remove),JSON.stringify(add),now,year));
  const results=await db.batch(statements);if(!results.at(-1)?.meta?.changes)throw new HttpError(404,'Calendario no encontrado');
  return readCalendar(db,year);
}
export default {
  async fetch(request,env){
    if(request.method==='OPTIONS')return new Response(null,{status:204,headers});
    const url=new URL(request.url);
    try{
      if(request.method==='GET' && url.pathname==='/calendar')return json(await readCalendar(env.DB,yearOf(url.searchParams.get('year'),2026)));
      if(request.method==='POST' && url.pathname==='/changes'){
        let data;try{data=await request.json();}catch{throw new HttpError(400,'JSON inválido');}
        if(!data || typeof data!=='object' || Array.isArray(data))throw new HttpError(400,'Datos inválidos');
        return json(await mutateDates(env.DB,data));
      }
      // Legacy app may still be open in a cached tab; never let /save write another year.
      // Keep old behavior only for 2026; new clients use /changes and only touch one person.
      if(request.method==='POST' && url.pathname==='/save'){
        let data;try{data=await request.json();}catch{throw new HttpError(400,'JSON inválido');}
        if(!data || typeof data!=='object'||yearOf(data.year,2026)!==2026)throw new HttpError(400,'Usa /changes para otros años');
        const agus=dateList(data.agus,2026,'Agus'),neal=dateList(data.neal,2026,'Neal');
        const old=await readCalendar(env.DB,2026);const official=new Set(old.companyDays);
        // Preserve already stored selections on protected days, without creating any new ones.
        const keep=(incoming,previous)=>[...new Set([...incoming.filter(d=>!official.has(d)),...previous.filter(d=>official.has(d))])].sort();
        await env.DB.prepare('UPDATE calendars SET agus_days=?, neal_days=?, updated_at=? WHERE year=?').bind(JSON.stringify(keep(agus,old.agus)),JSON.stringify(keep(neal,old.neal)),new Date().toISOString(),2026).run();
        return json({ok:true});
      }
      return json({error:'Ruta no encontrada'},404);
    } catch(e){if(e instanceof HttpError)return json({error:e.message},e.status);console.error('Calendar API error',e?.message);return json({error:'Error interno del servidor'},500);}
  },
};
