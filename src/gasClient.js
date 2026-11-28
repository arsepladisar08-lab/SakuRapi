(function (global) {
  'use strict';
  var memoryToken_ = null;
  var memoryRole_ = null;
  var SESSION_KEY = 'SAKURAPI_SESSION';
  var simulationState_ = null;
  var inFlightReads_ = Object.create(null);
  var pendingWrites_ = Object.create(null);
  var categories_ = ['Makanan','Transportasi','Tagihan','Belanja','Gaji','Freelance','Kesehatan','Hiburan','Lainnya'];
  var walletsSeed_ = [
    {id:'WALLET-CASH',name:'Tunai',type:'cash',balance:1250000,limit:3000000,color:'#0F766E'},
    {id:'WALLET-BCA',name:'BCA',type:'bank',balance:8250000,limit:12000000,color:'#1D4ED8'},
    {id:'WALLET-GOPAY',name:'GoPay',type:'ewallet',balance:475000,limit:1000000,color:'#7C3AED'},
    {id:'WALLET-INVEST',name:'Tabungan',type:'saving',balance:15000000,limit:20000000,color:'#B45309'}
  ];
  function uuid_(){if(global.crypto&&global.crypto.randomUUID)return global.crypto.randomUUID();var b=new Uint8Array(16);global.crypto.getRandomValues(b);b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;return Array.from(b,function(x){return x.toString(16).padStart(2,'0')}).join('').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/,'$1-$2-$3-$4-$5')}
  function config_(){return global.GASLY_CONFIG||{}}
  function execUrl_(){return String(config_().EXEC_URL||'').trim()}
  function isValidExecUrl_(url){return /^https:\/\/script\.google\.com\/macros\/s\/[^/]+\/exec(?:\?.*)?$/.test(String(url||''))}
  function isSimulationMode(){return !execUrl_()}
  function iso_(daysAgo){var d=new Date();d.setDate(d.getDate()-daysAgo);d.setHours(12,0,0,0);return d.toISOString()}
  function seed_(){var rows=[
    ['TRX-001','Gaji bulanan','Pemasukan',8500000,'IN','WALLET-BCA',1],['TRX-002','Belanja mingguan','Makanan',425000,'OUT','WALLET-BCA',2],['TRX-003','Transportasi kantor','Transportasi',180000,'OUT','WALLET-GOPAY',3],['TRX-004','Freelance desain','Pemasukan',1750000,'IN','WALLET-BCA',4],['TRX-005','Tagihan internet','Tagihan',350000,'OUT','WALLET-BCA',5],['TRX-006','Makan siang','Makanan',85000,'OUT','WALLET-CASH',6],['TRX-007','Pindah ke tabungan','Transfer',1000000,'TRANSFER','WALLET-BCA',7],['TRX-008','Dana darurat','Tabungan',1000000,'IN','WALLET-INVEST',7],['TRX-009','Belanja kebutuhan','Belanja',620000,'OUT','WALLET-BCA',8],['TRX-010','Isi saldo GoPay','Transfer',300000,'TRANSFER','WALLET-CASH',9],['TRX-011','Saldo GoPay','Transfer',300000,'IN','WALLET-GOPAY',9],['TRX-012','Kopi dan camilan','Makanan',65000,'OUT','WALLET-CASH',10],['TRX-013','Konsultasi kesehatan','Kesehatan',250000,'OUT','WALLET-BCA',11],['TRX-014','Proyek sampingan','Freelance',900000,'IN','WALLET-BCA',12],['TRX-015','Langganan aplikasi','Tagihan',149000,'OUT','WALLET-BCA',13],['TRX-016','Nonton akhir pekan','Hiburan',125000,'OUT','WALLET-GOPAY',14]
  ];return rows.map(function(r){return{id:r[0],title:r[1],category:r[2],amount:r[3],type:r[4],walletId:r[5],date:iso_(r[6]),status:'ACTIVE',updated_at:iso_(r[6]),dataClassification:'CONFIDENTIAL',file_id:null,file_url:null,is_seed:true}})}
  function state_(){if(!simulationState_)simulationState_={transactions:seed_(),wallets:walletsSeed_.map(function(w){return Object.assign({},w)}),budgets:[{category:'Makanan',limit:1800000},{category:'Transportasi',limit:650000},{category:'Tagihan',limit:900000},{category:'Belanja',limit:1200000},{category:'Hiburan',limit:500000}],receipts:{}};return simulationState_}
  function env_(ok,data,message,code){return{status:ok?'success':'error',data:data||null,message:message||'',code:code||(ok?'OK':'INTERNAL_ERROR'),meta:{schemaVersion:'1.0.0',timestamp:new Date().toISOString(),simulation:isSimulationMode()}}}
  function clone_(x){return JSON.parse(JSON.stringify(x))}
  function simulate_(action,payload){var s=state_(),p=payload||{};
    if(action==='auth.login'){if(String(p.passphrase||'').length<12)return env_(false,null,'Passphrase minimal 12 karakter.','FORBIDDEN');memoryToken_='PREVIEW-SESSION';memoryRole_='ADMIN';return env_(true,{token:memoryToken_,role:'ADMIN'},'Login preview berhasil.')}
    if(action==='auth.logout'){memoryToken_=null;memoryRole_=null;return env_(true,{},'Sesi preview berakhir.')}
    if(action==='auth.verifyPin'){if(!/^\d{6}$/.test(String(p.pin||'')))return env_(false,null,'PIN harus terdiri dari 6 digit.','FORBIDDEN');return env_(true,{stepUpToken:'PREVIEW-STEPUP-'+uuid_()},'PIN preview terverifikasi.')}
    if(action==='wallets.list')return env_(true,{wallets:clone_(s.wallets)});
    if(action==='budgets.list')return env_(true,{budgets:clone_(s.budgets)});
    if(action==='transactions.list')return env_(true,{transactions:clone_(s.transactions.filter(function(x){return x.status!=='ARCHIVED'}))});
    if(action==='transactions.create'){var id='TRX-'+uuid_().slice(0,8),tx={id:id,title:String(p.title||''),category:String(p.category||'Lainnya'),amount:Number(p.amount),type:p.type||'OUT',walletId:p.walletId,date:p.date||new Date().toISOString(),note:String(p.note||''),status:'ACTIVE',updated_at:new Date().toISOString(),dataClassification:'CONFIDENTIAL',file_id:null,file_url:null};if(!tx.title||!Number.isFinite(tx.amount)||tx.amount<=0)return env_(false,null,'Judul dan nominal transaksi harus valid.','VALIDATION_ERROR');s.transactions.unshift(tx);var w=s.wallets.find(function(x){return x.id===tx.walletId});if(w){if(tx.type==='IN')w.balance+=tx.amount;else if(tx.type==='OUT')w.balance-=tx.amount}return env_(true,{transaction:clone_(tx),uploadNonce:'PREVIEW-NONCE-'+uuid_()},'Transaksi berhasil dicatat.')}
    if(action==='transactions.transfer'){var from=s.wallets.find(function(x){return x.id===p.fromWalletId}),to=s.wallets.find(function(x){return x.id===p.toWalletId});var amount=Number(p.amount);if(!from||!to||from.id===to.id||!Number.isFinite(amount)||amount<=0||from.balance<amount)return env_(false,null,'Periksa kantong dan saldo transfer.','VALIDATION_ERROR');from.balance-=amount;to.balance+=amount;var now=new Date().toISOString(),id='TRF-'+uuid_().slice(0,8);s.transactions.unshift({id:id,title:p.note||'Transfer ke '+to.name,category:'Transfer',amount:amount,type:'TRANSFER',walletId:from.id,date:now,status:'ACTIVE',updated_at:now,dataClassification:'CONFIDENTIAL'});return env_(true,{transferId:id},'Transfer berhasil.')}
    if(action==='transactions.delete'){var item=s.transactions.find(function(x){return x.id===p.id});if(!item)return env_(false,null,'Transaksi tidak ditemukan.','NOT_FOUND');item.status='ARCHIVED';item.updated_at=new Date().toISOString();return env_(true,{id:item.id},'Transaksi diarsipkan.')}
    if(action==='file.ticket')return env_(true,{ticket:'PREVIEW-TICKET-'+uuid_()},'Tiket unggah preview diterbitkan.');
    if(action==='file.upload'){var rec=s.transactions.find(function(x){return x.id===p.entityId});if(rec){rec.file_id='PREVIEW-FILE-'+uuid_();rec.file_url='https://drive.google.com/file/d/'+rec.file_id+'/view';s.receipts[rec.id]=true}return env_(true,{file_id:rec?rec.file_id:'PREVIEW-FILE',file_url:rec?rec.file_url:'https://drive.google.com'},'Bukti tersimpan di Drive simulasi.')}
    return env_(false,null,'Aksi tidak tersedia pada Preview Mode: '+action,'NOT_FOUND')
  }
  function getToken_(){if(memoryToken_)return memoryToken_;if(config_().ALLOW_SESSION_STORAGE){try{return global.sessionStorage.getItem(SESSION_KEY)}catch(e){return null}}return null}
  function setToken_(token,role,persist){memoryToken_=token||null;memoryRole_=role||null;try{if(config_().ALLOW_SESSION_STORAGE&&persist&&token)global.sessionStorage.setItem(SESSION_KEY,token);else if(global.sessionStorage)global.sessionStorage.removeItem(SESSION_KEY)}catch(e){}}
  function retryDelay_(attempt){return new Promise(function(resolve){setTimeout(resolve,Math.min(2400,250*Math.pow(2,attempt-1)))})}
  async function fetchTimeout_(url,opts,ms){var controller=new AbortController(),timer=setTimeout(function(){controller.abort()},ms);opts.signal=controller.signal;try{return await fetch(url,opts)}finally{clearTimeout(timer)}}
  function parseResponse_(response,raw){
    var res;try{res=JSON.parse(raw)}catch(e){var hint=/google\.com\/accounts|ServiceLogin|signin/i.test(raw)?'Google meminta autentikasi atau akses Web App belum publik.':'Server tidak mengembalikan JSON.';var err=new Error(hint);err.code='INVALID_RESPONSE';err.httpStatus=response.status;throw err}
    if(!res||!['success','error'].includes(res.status)||typeof res.code!=='string'){var invalid=new Error('Envelope respons GAS tidak sesuai kontrak.');invalid.code='INVALID_ENVELOPE';invalid.httpStatus=response.status;throw invalid}
    if(!response.ok){var httpErr=new Error(res.message||('HTTP '+response.status));httpErr.code=res.code||'HTTP_ERROR';httpErr.httpStatus=response.status;httpErr.envelope=res;throw httpErr}
    return res
  }
  function wireAction_(action){
    return ({
      'transactions.list':'transaction.list',
      'wallets.list':'wallet.list',
      'budgets.list':'budget.list',
      'transactions.create':'transaction.create',
      'transactions.transfer':'transaction.transfer',
      'transactions.delete':'transaction.delete'
    })[action]||action;
  }
  function wirePayload_(action,payload){
    var p=Object.assign({},payload||{});
    if(action==='transactions.create'){
      p.transaction_type=p.type==='IN'?'INCOME':p.type==='OUT'?'EXPENSE':p.type;
      p.wallet_id=p.walletId;
      p.transaction_date=p.date;
      p.description=p.note||p.title||'';
      p.category_id=p.category;
      delete p.type;delete p.walletId;delete p.date;delete p.note;delete p.title;delete p.category;delete p.dataClassification;
    }else if(action==='transactions.transfer'){
      p.wallet_id=p.fromWalletId;
      p.destination_wallet_id=p.toWalletId;
      p.description=p.note||'';
      p.transaction_type='TRANSFER';
      delete p.fromWalletId;delete p.toWalletId;delete p.note;
    }else if(action==='transactions.delete'){
      p.transaction_id=p.id;
      delete p.id;
    }else if(action==='auth.verifyPin'){
      if(p.targetAction==='transactions.delete')p.targetAction='transaction.delete';
    }
    return p;
  }
  function normalizeTransaction_(t,fallback){
    var x=t||{},f=fallback||{},type=String(x.transaction_type||'').toUpperCase();
    return Object.assign({},x,{
      id:x.transaction_id||x.id||'',
      title:x.description||x.title||f.title||'',
      category:x.category||x.category_id||f.category||'Lainnya',
      amount:Number(x.amount)||0,
      type:type==='INCOME'?'IN':type==='EXPENSE'?'OUT':(type||x.type||'OUT'),
      walletId:x.wallet_id||x.walletId||f.walletId||'',
      date:x.transaction_date||x.date||f.date||'',
      note:x.description||x.note||f.note||'',
      status:(x.is_deleted===true||String(x.is_deleted).toUpperCase()==='TRUE')?'ARCHIVED':'ACTIVE',
      updated_at:x.updated_at||'',
      file_id:x.attachment_file_id||x.file_id||null,
      file_url:x.attachment_file_id?'https://drive.google.com/file/d/'+x.attachment_file_id+'/view':(x.file_url||null)
    });
  }
  function adaptResponse_(action,result,payload){
    if(!result||result.status!=='success'||!result.data)return result;
    var d=result.data;
    if(action==='transactions.list'&&Array.isArray(d.transactions))d.transactions=d.transactions.map(function(t){return normalizeTransaction_(t)});
    if(action==='wallets.list'&&Array.isArray(d.wallets))d.wallets=d.wallets.map(function(w){return Object.assign({},w,{id:w.wallet_id||w.id,balance:Number(w.current_balance!==undefined?w.current_balance:w.balance)||0,limit:Number(w.limit)||0,type:w.description||w.currency||'Kantong'})});
    if(action==='budgets.list'&&Array.isArray(d.budgets))d.budgets=d.budgets.map(function(b){return Object.assign({},b,{category:b.category||b.category_id||'Lainnya',limit:Number(b.limit_amount!==undefined?b.limit_amount:b.limit)||0})});
    if((action==='transactions.create'||action==='transactions.transfer')&&d.transaction)d.transaction=normalizeTransaction_(d.transaction,payload);
    if(action==='transactions.delete'&&d.transaction_id)d.id=d.transaction_id;
    return result;
  }
  function pendingKey_(action,payload){
    if(action.indexOf('auth.')===0)return '';
    var p=payload||{},identity=p;
    if(action==='transactions.delete')identity={id:p.id,expected_updated_at:p.expected_updated_at};
    if(action==='file.upload')identity={entity:p.entity,entityId:p.entityId,uploadNonce:p.uploadNonce,fileName:p.fileName,mimeType:p.mimeType};
    return action+'|'+String(getToken_()||'')+'|'+JSON.stringify(identity);
  }
  function request(action,payload,options){
    var opts=options||{},key=String(action||'');
    if(!key)return Promise.resolve(env_(false,null,'Aksi request wajib diisi.','VALIDATION_ERROR'));
    if(isSimulationMode())return Promise.resolve(simulate_(key,payload));
    var url=execUrl_();if(!isValidExecUrl_(url))return Promise.resolve(env_(false,null,'URL Google Apps Script Web App /exec tidak valid.','CONFIG_ERROR'));
    var wireAction=wireAction_(key),wirePayload=wirePayload_(key,payload);\n    var read=/\.(list|get)$/.test(key),pendingKey=read?'':pendingKey_(key,payload);
    var idem=read?null:(opts.idemKey||(pendingKey?(pendingWrites_[pendingKey]||(pendingWrites_[pendingKey]=uuid_())):uuid_()));
    var requestBody=JSON.stringify({action:wireAction,v:1,auth:getToken_(),idem:idem,payload:wirePayload});
    var readKey=key+'|'+JSON.stringify(payload||{})+'|'+String(getToken_()||'');
    var maxRetries=opts.maxRetries===undefined?(read?2:0):Math.max(0,Number(opts.maxRetries)||0);
    var attempts=0,mayRetry=read||Boolean(opts.idemKey),timeout=Number(opts.timeoutMs)||Number(config_().REQUEST_TIMEOUT_MS)||20000;
    if(read&&inFlightReads_[readKey]&&!opts.noDedupe)return inFlightReads_[readKey];
    var task=(async function(){
      while(true){try{
        var response=await fetchTimeout_(url,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},redirect:'follow',body:requestBody},timeout);
        var result=adaptResponse_(key,parseResponse_(response,await response.text()),payload);
        if(result.status==='success'&&result.code==='OK'&&key==='auth.login'&&result.data&&result.data.token)setToken_(result.data.token,result.data.role,opts.persistInTab);
        if(result.code==='FORBIDDEN'&&key.indexOf('auth.')!==0)setToken_(null,null,false);
        if(result.status==='error'&&result.code==='LOCK_TIMEOUT'&&attempts<maxRetries&&mayRetry){attempts++;await retryDelay_(attempts);continue}
        if(pendingKey&&result.code!=='LOCK_TIMEOUT')delete pendingWrites_[pendingKey];
        return result
      }catch(err){
        if(attempts<maxRetries&&mayRetry&&(read||err.code==='LOCK_TIMEOUT')){attempts++;await retryDelay_(attempts);continue}
        var message=err.name==='AbortError'?'Request GAS timeout. Status server belum dapat dipastikan; jangan kirim ulang operasi tulis tanpa idempotency key yang sama.':(err.httpStatus?'HTTP '+err.httpStatus+': ':'')+(err.message||'Tidak dapat terhubung ke Google Apps Script.');
        return env_(false,null,message,err.name==='AbortError'?'REQUEST_TIMEOUT':(err.code||'NETWORK_ERROR'))
      }}
    })();
    if(read&&!opts.noDedupe){inFlightReads_[readKey]=task;task.finally(function(){if(inFlightReads_[readKey]===task)delete inFlightReads_[readKey]})}
    return task
  }
  global.GaslyClient={request:request,isSimulationMode:isSimulationMode,getSessionToken:getToken_,getSessionRole:function(){return memoryRole_},setSessionToken:setToken_,clearSession:function(){setToken_(null,null,false)},loginWithPassphrase:function(account,passphrase,persist){return request('auth.login',{account:account||'admin',passphrase:passphrase},{maxRetries:0,persistInTab:persist})},verifyStepUpPin:function(pin,targetAction){return request('auth.verifyPin',{pin:String(pin),targetAction:targetAction},{maxRetries:0})},logout:function(){return request('auth.logout',{}, {maxRetries:0})},generateUuidV4:uuid_};
})(window);
