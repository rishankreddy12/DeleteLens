import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {dispatch} from '../../cloud-backend/tests/http.mjs'
import {transaction,schemaOf,db,initialize,legacyWorkspace} from './fixtures.mjs'
import {catalog,q} from '../../cloud-backend/engine/schema.mjs'
import {analyze} from '../cloud/analyze.mjs'
import {randomUUID} from 'node:crypto'
const url=new URL(process.env.DATABASE_URL)
assert.equal(process.env.NODE_ENV,'test')
assert.equal(url.hostname,'127.0.0.1')
assert.equal(url.port,'55481')
assert.equal(url.pathname,'/playground')
const account={id:randomUUID()}
await initialize()
await db("insert into dl_private.accounts(id,email,password_hash) values($1,$2,'test')",[account.id,account.id+'@example.test'])
const call=async(path,data,query='')=>{
 const work=[]
 const response=await dispatch(data?'POST':'GET',path,new URLSearchParams(query),data,p=>work.push(p),account)
 await Promise.all(work);return response
}
test('cloud API, exact PostgreSQL diff, what-if and scoping',async()=>{
 const w=await call('workspaces',{name:'Integration '+randomUUID(),mode:'SANDBOX'})
 const base='workspaces/'+w.id+'/',scope='workspace='+w.id
 const schema=schemaOf(w)
 const fixture=await readFile(new URL('../../database/templates/ecommerce.sql',import.meta.url),'utf8')
 await transaction(null,true,async c=>{
 await c.query('set local search_path='+q(schema))
 await c.query(fixture)
 })
 const cat=await call(base+'schema')
 const opening=await call(base+'schema',null,'initial=1')
 const first=Object.values(cat.tables)[0]
 assert.equal(opening.fingerprint,cat.fingerprint)
 assert.equal(opening.initial.id,first.id)
 assert.deepEqual(opening.initial.page,await call(base+'tables/'+first.id+'/rows'))
 assert.equal(cat.initial,undefined)
 const table=Object.values(cat.tables).find(t=>t.name==='customers')
 assert.equal(cat.relationships.length,5)
 const rows=await call(base+'tables/'+table.id+'/rows')
 assert.equal(rows.length,3)
 const fk=cat.relationships.find(f=>f.name==='orders_customer_id_fkey')
 const request={operation:'DELETE',keys:[{id:'101'}],tableId:table.id,overrides:{[fk.id]:'RESTRICT'},fingerprint:cat.fingerprint}
 const job=await call(base+'comparisons',request)
 const report=await call('simulations/'+job.id,null,scope)
 assert.equal(report.state,'DONE');assert.equal(report.baseline.status,'COMPLETE_WITHIN_SUPPORTED_MODEL')
 assert.equal(report.baseline.summary.totalDeletes,9);assert.equal(report.baseline.summary.updatedRows,2)
 assert.equal(report.alternative.status,'BLOCKED')
 await assert.rejects(call('simulations/'+job.id,null,'workspace='+randomUUID()))
 await transaction(null,true,async c=>{
 await c.query('set local search_path='+q(schema))
 const before=await c.query('select * from customers where id=101')
 assert.equal(before.rowCount,1)
 await c.query('savepoint verify')
 await c.query('delete from customers where id=101')
 for(const e of report.baseline.effects){
 const result=await c.query('select * from '+q(e.table)+' where id=$1',[e.key.id])
 if(e.action==='UPDATE'){assert.equal(result.rowCount,1);assert.equal(result.rows[0].customer_id,null)}
 else assert.equal(result.rowCount,0)
 }
 await c.query('rollback to verify')
 })
 await call(base+'scenarios',{name:'Restriction',request})
 assert.equal((await call(base+'simulations')).length,2)
})
test('sandbox forms, composite names, deduplication and cycles',async()=>{
 const w=await call('workspaces',{name:'Structured tables',mode:'SANDBOX'})
 const path='workspaces/'+w.id+'/'
 await call(path+'tables',{name:'nodes',columns:[{name:'id',type:'integer',pk:true},{name:'parent',type:'integer'}]})
 const t=Object.values((await call(path+'schema')).tables)[0]
 await call(path+'relationships',{child:t.id,parent:t.id,from:['parent'],to:['id'],action:'CASCADE',onUpdate:'NO ACTION'})
 await call(path+'tables/'+t.id+'/rows',{id:'1'})
 await call(path+'tables/'+t.id+'/rows',{id:'2',parent:'1'})
 await transaction(null,true,async c=>{
 const s=q(schemaOf(w));await c.query('update '+s+'.nodes set parent=2 where id=1')
 await c.query('create table '+s+'.other(a int, b int,primary key(a,b), foreign key(a) references '+s+'.nodes(id) on delete cascade, foreign key(b) references '+s+'.nodes(id) on delete cascade);insert into '+s+'.other values(1,2)')
 const cat=await catalog(c,schemaOf(w))
 const r=await analyze(c,cat,{operation:'DELETE',keys:[{id:'1'}],tableId:t.id},{},async()=>{})
 assert.equal(r.edges.length,4);assert.equal(r.effects.length,3)
 })
 await assert.rejects(call(path+'tables',{name:'not a valid name',columns:[{type:'text',name:'id',pk:true}]}))
 await assert.rejects(call('connections/test',{source:'UNCONFIGURED'}))
})

test("worksheet uses catalog-scoped SQL and atomic multi-row writes",async()=>{
 const w=await call("workspaces",{name:"Worksheet "+randomUUID(),mode:"SANDBOX"})
 const path="workspaces/"+w.id+"/worksheet"
 const sql=sql=>call(path,{sql})
 const result=await sql(`-- multi statement script
 CREATE TABLE teams (id int primary key, name text not null);
 CREATE TABLE staff (id integer primary key, team int references teams(id) on delete cascade, role text default 'member');
 INSERT INTO teams VALUES (1, 'O''Brien; team'), (2, 'Test');
 INSERT INTO staff (id,team) VALUES (5,1),(6,1);
 SELECT name FROM teams WHERE id=1 LIMIT 1;`)
 assert.deepEqual(result.results.at(-1).rows,[["O'Brien; team"]])
 await call(path,{name:"staff",columns:["id","team","role"],rows:[["7","1",""],["8","1",null]]})
 assert.deepEqual((await sql("SELECT id, role FROM staff WHERE team=1 ORDER BY id DESC LIMIT 2")).results[0].rows,[["8",null],["7","member"]])
 await assert.rejects(sql("INSERT INTO teams VALUES (3,'third'); INSERT INTO staff VALUES(5,3,DEFAULT)"))
 await assert.rejects(call(path,{name:"teams",columns:["id","name"],rows:[["4","ok"],["1","duplicate"]]}))
 assert.equal((await sql("select * from teams")).results[0].rows.length,2)
 for(const invalid of ["delete from teams;select * from teams","select * from dl_private.events","select * from pg_class","select now()","select * from staff limit 101","insert into staff values(9,99,null)","create table nope (id text)","select * from teams; drop table staff"]) await assert.rejects(sql(invalid))
})
test("case resolution and SQL impact without source changes",async()=>{
 const w=await call("workspaces",{name:"Impact "+randomUUID(),mode:"SANDBOX"})
 const sql=sql=>call("workspaces/"+w.id+"/worksheet",{sql})
 await sql(`CREATE TABLE "Students" ("ID" integer primary key, "Name" text);
 CREATE TABLE grades (id int primary key, student int references students(id) on update cascade on delete cascade);
 INSERT INTO students (id,name) VALUES (1,'One'),(2,'Two');
 INSERT INTO grades VALUES (9,1),(10,2);`)
 const read=async()=> (await sql("select * from students order by id; select * from grades order by id")).results;
 const before=await read()
 assert.equal(before[0].rows.length,2)
 await assert.rejects(sql('select * from "students"'))
 for(const [op,count] of [["update students set id=3 where id=1",2],["delete from students where id=1",2],["truncate students cascade",4],["update students set name='Three' where id=1",1],["delete from students where id=55",0]]){
  const {impact:r}=await sql(op)
  assert.equal(r.tables.reduce((sum,t)=>sum+t.count,0),count,op)
  if(count>1)assert.equal(r.links[0].action,"CASCADE")
  assert.deepEqual(await read(),before)
 }
 assert.ok((await sql("truncate table Students")).impact.blocked)
 assert.ok((await sql("update students set id=2 where id=1")).impact.blocked)
 await sql("create table restrictor(id int primary key, sid int references students(id)); insert into restrictor values(1,1)")
 assert.ok((await sql("delete from students where id=1")).impact.blocked)
 assert.deepEqual(await read(),before)
})
test("RESTRICT reports a blocker and preserves rows", async()=>{
 const w=await call("workspaces",{name:"Restrict "+randomUUID(),mode:"SANDBOX"})
 const sql=sql=>call("workspaces/"+w.id+"/worksheet",{sql})
 await sql("create table students(id integer primary key);create table loans(id integer primary key,student_id integer references students(id) on delete restrict);insert into students values(2);insert into loans values(1,2)")
 const {impact}=await sql("delete from students where id=2")
 assert.match(impact.blocked,/loans_student_id_fkey/)
 assert.equal(impact.links[0].action,"BLOCKED")
 assert.deepEqual((await sql("select * from students")).results[0].rows,[["2"]])
})
test("structure review, commits, conflicts and dependency protection",async()=>{
 const w=await call("workspaces",{name:"Structure "+randomUUID(),mode:"SANDBOX"})
 const path="workspaces/"+w.id+"/"
 const sql=sql=>call(path+"worksheet",{sql})
 await sql("create table classes(id integer primary key); create table seats(id integer primary key, class_id integer references classes(id) on delete restrict);insert into classes values(1);insert into seats values(7,1)")
 const schema=()=>call(path+"schema")
 const initial=await schema()
 const child=Object.values(initial.tables).find(t=>t.name==="seats").id
 const parent=Object.values(initial.tables).find(t=>t.name==="classes").id
 const run=(payload,cat,apply=false,extra={})=>call(path+"schema/change",{tableId:child,fingerprint:cat.fingerprint,...payload,apply,...extra})
 const add={operation:"addColumn",name:"room",type:"text",initial:"O'Brien",required:true}
 const review=await run(add,initial)
 assert.equal(review.count,"1")
 assert.equal((await schema()).fingerprint,initial.fingerprint)
 await run(add,initial,true)
 await assert.rejects(run(add,initial,true),/Schema changed/)
 assert.deepEqual((await sql("select room from seats")).results[0].rows,[["O'Brien"]])
 await assert.rejects(run({operation:"dropTable",tableId:parent},await schema()))
 await assert.rejects(run({operation:"dropColumn",column:"class_id"},await schema()))
 await assert.rejects(run({operation:"addColumn",name:"empty",type:"text",initial:"",required:true},await schema()))
 await run({operation:"renameColumn",column:"room",name:"location"},await schema(),true)
 await run({operation:"renameTable",name:"bookings"},await schema(),true)
 const beforeRules=await schema()
 await run({operation:"rules",fk:beforeRules.relationships[0].id,action:"CASCADE",onUpdate:"CASCADE"},beforeRules,true)
 assert.equal((await sql("delete from classes where id=1")).impact.tables.length,2)
 const drop={operation:"dropColumn",column:"location"}
 const cat=await schema()
 await assert.rejects(run(drop,cat,true))
 const verified=await run(drop,cat)
 await run(drop,cat,true,{confirm:verified.confirm,count:verified.count})
 assert.deepEqual((await sql("select * from bookings")).results[0].rows,[["7","1"]])
})

test("structure SQL stays scoped, reviewed and dependency-aware",async()=>{
 const w=await call("workspaces",{name:"Structure SQL "+randomUUID(),mode:"SANDBOX"})
 const path="workspaces/"+w.id+"/"
 const query=sql=>call(path+"worksheet",{sql})
 await query('create table "Students"(id int primary key, name text); create table grades(id int primary key, student_id int references "Students"(id)); insert into "Students" values(1,\'Sam\')')
 const schema=()=>call(path+"schema")
 const initial=await schema()
 const id=Object.values(initial.tables).find(t=>t.name==="Students").id
 const review=async(sql,extra={})=>call(path+"schema/change",{operation:"sql",tableId:id,fingerprint:(await schema()).fingerprint,sql,apply:false,...extra})
 const ddl="ALTER TABLE students ADD COLUMN city text DEFAULT 'O''Brien' NOT NULL;"
 const result=await review(ddl)
 assert.equal(result.count,"1")
 assert.equal(initial.fingerprint,(await schema()).fingerprint)
 await assert.rejects(review(ddl,{apply:true,count:"0"}),/Row count changed/)
 await review(ddl,{apply:true,count:result.count})
 assert.deepEqual((await query('SELECT city FROM students')).results[0].rows,[["O'Brien"]])
 await assert.rejects(review("DROP TABLE grades"),/selected table/)
 await assert.rejects(review("ALTER TABLE students DROP COLUMN city; DROP TABLE grades;"),/one supported/)
 await assert.rejects(review("DROP TABLE students CASCADE"),/one supported/)
 await assert.rejects(review("DROP TABLE students"))
 await assert.rejects(review("ALTER TABLE students DROP COLUMN id"),/primary key/)
 await assert.rejects(review("ALTER TABLE students ALTER COLUMN city SET DEFAULT now()"))
 for(const command of ["RENAME COLUMN city TO town","ALTER COLUMN city DROP NOT NULL","ALTER COLUMN city SET DEFAULT 'Delhi'","ALTER COLUMN city DROP DEFAULT","ALTER COLUMN city TYPE varchar(100)","RENAME TO pupils"]){
   await review('ALTER TABLE "Students" '+command)
 }
 const remove="ALTER TABLE students DROP COLUMN city"
 const verified=await review(remove)
 assert.equal(verified.confirm,"Students.city")
 await assert.rejects(review(remove,{apply:true,count:"1"}),/exact name/)
 await review(remove,{apply:true,count:"1",confirm:verified.confirm})
 assert.deepEqual((await query("SELECT * FROM students")).results[0].rows,[["1","Sam"]])
})

test("dialect choice is scoped, saved, and preserved on schema import",async()=>{
 await assert.rejects(call("workspaces",{name:"Invalid",mode:"SANDBOX",dialect:"unknown"}),/dialect/);
 for(const dialect of ["MySQL","SQLite"]){
 const mysql=dialect==="MySQL";
 const w=await transaction(null,true,c=>legacyWorkspace(c,account,randomUUID(),dialect));
 assert.equal(w.dialect,dialect);
 assert.equal((await call("workspaces")).find(x=>x.id===w.id).dialect,dialect);
 const path="workspaces/"+w.id+"/",sql=text=>call(path+"worksheet",{sql:text});
 const parent=mysql?"`Students`":'"Students"';
 await sql("CREATE TABLE "+parent+" (id "+(mysql?"INT AUTO_INCREMENT PRIMARY KEY, name VARCHAR(255), joined DATETIME":"INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, score REAL")+"); INSERT INTO students (name) VALUES ('A'),('B'); CREATE TABLE classes (id INT PRIMARY KEY, student_id INT, FOREIGN KEY(student_id) REFERENCES Students(id) ON DELETE CASCADE ON UPDATE CASCADE); INSERT INTO classes VALUES (10,1)");
 const cat=await call(path+"schema");
 assert.equal(cat.dialect,dialect);
 const t=Object.values(cat.tables).find(x=>x.name==="Students");
 assert.equal(t.columns[0].identity,true);
 assert.equal((await sql("delete from "+parent+" where id=1")).impact.tables.length,2);
 assert.equal((await sql("update students set id=3 where id=1")).impact.tables.length,2);
 assert.deepEqual((await sql("select id from students order by id")).results[0].rows,[["1"],["2"]]);
 await sql("insert into students(id,name) values(10,'C');insert into students(name) values('D')");
 assert.deepEqual((await sql("select id from students where name='D'")).results[0].rows,[["11"]]);
 if(mysql){
 await assert.rejects(sql("truncate students cascade"),/CASCADE/);
 assert.match((await sql("truncate students")).impact.blocked,/MySQL/);
 await sql("insert into students(name) values ('Long name')");
 await assert.rejects(call(path+"schema/change",{operation:"sql",tableId:t.id,fingerprint:cat.fingerprint,sql:"ALTER TABLE Students MODIFY COLUMN name VARCHAR(4)",apply:false}),/longer than 4/);
 await assert.rejects(sql("create table bad(id INT PRIMARY KEY, ref INT REFERENCES Students(id) ON DELETE SET DEFAULT)"),/SET DEFAULT/);
 }else await assert.rejects(sql("truncate students"),/DELETE FROM/);
 const review=await call(path+"schema/change",{operation:"sql",tableId:t.id,fingerprint:cat.fingerprint,sql:"ALTER TABLE "+parent+" ADD COLUMN extra "+(mysql?"DATETIME":"REAL"),apply:false});
 assert.equal(review.applied,false);
 const {code}=await call(path+"share",{action:"generate"});
 const copy=await call("workspaces/import",{code});
 assert.equal(copy.dialect,dialect);
 assert.equal((await call("workspaces/"+copy.id+"/schema")).relationships.length,1);
 }
})
