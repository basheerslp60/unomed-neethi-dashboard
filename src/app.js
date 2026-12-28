import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "./config.js";

const $ = id => document.getElementById(id);
// Capture the review action at document level so it still works if later
// dashboard initialization replaces or re-renders parts of the sales form.
function handleSalesReview(event) {
  event?.preventDefault?.();
  try {
    openSalesConfirmation(event);
  } catch (error) {
    const status = $('salesMsg');
    if (status) {
      status.textContent = error?.message || 'Could not open the report review. Please refresh and try again.';
      status.style.color = '#a21d37';
    }
    console.error('Daily sales review error:', error);
  }
}
// Capture the review click before other handlers can swallow it.
// This also survives later UI re-renders of the sales-entry form.
document.addEventListener('click', event => {
  const target = event.target instanceof Element ? event.target.closest('#reviewSalesSubmit') : null;
  if (!target) return;
  event.preventDefault();
  event.stopPropagation();
  handleSalesReview(event);
}, true);

// Keep keyboard/Enter submission routed through the same review step.
$('salesForm')?.addEventListener('submit', handleSalesReview);

// Keep the confirmation modal attached to body so parent containers cannot
// clip it or interfere with its visibility.
const salesModalElement = $('salesConfirmModal');
if (salesModalElement && salesModalElement.parentElement !== document.body) {
  document.body.appendChild(salesModalElement);
}
if (salesModalElement) {
  salesModalElement.classList.add('hidden');
  salesModalElement.setAttribute('aria-hidden', 'true');
}

const names = ["Complete HC 599","My Health 999","Cardiac HC","EHC 2500","EHC Advanced 3500","Healthy Women 699","Healthy Men","EHC PRO 8499","Hairfall","Vitamin Profile","PCOD Mini","Onam Camp","Other Packages"];
let db, user, profile, branches = [], reports = [], targets = [];
let complianceRowsCache = [], complianceNetworkFilter = 'ALL', complianceChecked = false;
let employeeTaskAlerts = [];
let editingReportId = null;
let overviewReports = [];
let overviewPreviousReports = [];
let overviewPeriod = '7';
let overviewChartVisible = { group:true, unomed:true, neethi:true };
let overviewNetwork = 'ALL';
let overviewBranchesExpanded = false;
let broadcastItemsCache = [], broadcastActiveIndex = 0, broadcastTimer = null, broadcastUploadBusy = false;
const now = new Date();
const today = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0,10);
$('date').value = today;
$('branchTargetMonth').value = today.slice(0,7);
if ($('performanceMonth')) $('performanceMonth').value = today.slice(0,7);
function portalNavigate(targetId) {
  const button=document.querySelector(`.nav-button[data-target="${CSS.escape(targetId)}"]`);
  if(!button || button.classList.contains('hidden') || button.classList.contains('nav-hidden')) return false;
  setPortalView(targetId);
  return true;
}
function renderPortalSearch(query='') {
  const box=$('portalSearchResults');
  if(!box) return;
  const q=String(query||'').trim().toLowerCase();
  if(!q){box.classList.add('hidden');box.innerHTML='';return;}
  const matches=[...document.querySelectorAll('.nav-button[data-target]')]
    .filter(b=>!b.classList.contains('hidden')&&!b.classList.contains('nav-hidden'))
    .map(b=>({id:b.dataset.target,label:b.textContent.trim(),button:b}))
    .filter(x=>x.label.toLowerCase().includes(q));
  box.innerHTML=matches.length?matches.map(x=>`<button type="button" class="portal-search-result" role="option" data-search-target="${esc(x.id)}"><span>${esc(x.label)}</span><small>Open module ↗</small></button>`).join(''):'<p class="portal-empty-note">No matching modules. Try another keyword.</p>';
  box.classList.remove('hidden');
}
function renderPortalNotifications() {
  const list=$('portalNotificationsList'),badge=$('portalNotificationBadge');
  if(!list||!badge) return;
  const isManagement=profile&&profile.role!=='branch_staff';
  const alerts=isManagement?complianceRowsCache.filter(r=>r.status==='Missing'||r.status==='Needs review'):[];
  const taskAlerts=employeeTaskAlerts||[];
  const total=alerts.length+taskAlerts.length;
  badge.textContent=String(total);badge.classList.toggle('hidden',total===0);
  const branchHtml=alerts.slice(0,12).map(r=>`<button type="button" class="portal-notification-item" data-notification-target="complianceSection"><span class="portal-notification-dot ${r.status==='Missing'?'is-missing':'is-review'}"></span><span><strong>${esc(r.branch_name||'Branch')}</strong><small>${esc(r.network||'')} · ${esc(r.status)} · ${esc(r.action||'Follow up required')}</small></span><b>›</b></button>`).join('');
  const taskHtml=taskAlerts.slice(0,12).map(t=>`<button type="button" class="portal-notification-item" data-notification-target="employeeSection"><span class="portal-notification-dot is-missing"></span><span><strong>${esc(t.title)}</strong><small>${esc(t.employee_name||'Employee')} · ${t.due_date<today?'Overdue':'Due today'}</small></span><b>›</b></button>`).join('');
  if(!total){list.innerHTML=complianceChecked?'<div class="portal-notification-empty"><strong>All clear</strong><p>No branch follow-ups or overdue employee tasks are currently visible.</p></div>':'<div class="portal-notification-empty"><strong>No current alerts</strong><p>Alerts appear when compliance checks or employee task deadlines identify follow-ups.</p></div>';return;}
  list.innerHTML=(alerts.length?`<div class="portal-notification-summary">${alerts.length} branch compliance follow-up${alerts.length===1?'':'s'}</div>${branchHtml}`:'')+(taskAlerts.length?`<div class="portal-notification-summary">${taskAlerts.length} employee task deadline${taskAlerts.length===1?'':'s'}</div>${taskHtml}`:'');
}
function initPortalCommandBar(){
  $('portalGlobalSearch')?.addEventListener('input',e=>renderPortalSearch(e.target.value));
  $('portalGlobalSearch')?.addEventListener('keydown',e=>{
    if(e.key==='Escape'){$('portalSearchResults')?.classList.add('hidden');e.target.blur();}
    if(e.key==='Enter'){const first=$('portalSearchResults')?.querySelector('[data-search-target]');if(first){portalNavigate(first.dataset.searchTarget);$('portalSearchResults').classList.add('hidden');e.target.value='';}}
  });
  $('portalSearchResults')?.addEventListener('click',e=>{const b=e.target.closest('[data-search-target]');if(!b)return;portalNavigate(b.dataset.searchTarget);$('portalSearchResults').classList.add('hidden');$('portalGlobalSearch').value='';});
  $('portalNotificationsBtn')?.addEventListener('click',()=>{$('portalNotificationsPanel')?.classList.toggle('hidden');renderPortalNotifications();});
  $('portalNotificationsClose')?.addEventListener('click',()=>$('portalNotificationsPanel')?.classList.add('hidden'));
  $('portalNotificationsList')?.addEventListener('click',e=>{const b=e.target.closest('[data-notification-target]');if(b){portalNavigate(b.dataset.notificationTarget);$('portalNotificationsPanel').classList.add('hidden');}});
  $('portalQuickLinks')?.addEventListener('click',e=>{const b=e.target.closest('[data-quick-target]');if(!b)return;portalNavigate(b.dataset.quickTarget);});
  document.addEventListener('keydown',e=>{if(e.key==='/'&&!['INPUT','TEXTAREA','SELECT'].includes(document.activeElement?.tagName)&&!e.ctrlKey&&!e.metaKey){e.preventDefault();$('portalGlobalSearch')?.focus();}});
}

function setPortalView(targetId) {
  const layout = document.querySelector('.app-layout');
  const content = document.querySelector('.app-content');
  if (!layout || !content) return;
  const overviewIds = new Set(['overviewTop']);
  const overviewSupport = new Set(['overviewTop']);
  const isOverview = overviewIds.has(targetId);
  const overviewElements = [
    $('portalCommandBar'),
    $('portalQuickLinks'),
    $('overviewTop'),
    content.querySelector('.heading'),
    content.querySelector('.heading + div'),
    $('overviewDashboard'),
    $('broadcastOverview'),
    $('stats'),
    $('executiveSection')
  ].filter(Boolean);
  [...content.children].forEach(node => {
    const alwaysVisible = node.id === 'portalCommandBar' || node.id === 'portalQuickLinks';
    const keep = alwaysVisible || (isOverview ? overviewElements.includes(node) : node.id === targetId);
    node.classList.toggle('portal-view-hidden', !keep);
  });
  document.querySelectorAll('.nav-button[data-target]').forEach(button => {
    button.classList.toggle('active', button.dataset.target === targetId);
  });
  layout.dataset.activeView = targetId;
  content.scrollTop = 0;
  if (window.matchMedia('(max-width: 760px)').matches) { layout.classList.remove('sidebar-open'); $('mobileNavToggle')?.setAttribute('aria-expanded','false'); const icon=$('mobileNavToggle')?.querySelector('.mobile-nav-trigger-icon'); if(icon) icon.textContent='☰'; }
}
document.querySelectorAll('.nav-button[data-target]').forEach(button => {
  button.addEventListener('click', () => {
    const target = $(button.dataset.target);
    if (!target || button.classList.contains('nav-hidden')) return;
    setPortalView(button.dataset.target);
    if (button.dataset.target === 'inventorySection') void loadInventoryModule();
    if (button.dataset.target === 'instrumentSection') void loadInstrumentModule();
    if (button.dataset.target === 'b2bSection') void loadB2BModule();
    if (button.dataset.target === 'b2cSection') void loadB2CModule();
    if (button.dataset.target === 'technicalOperationsSection') void loadTechnicalOperations();
    if (button.dataset.target === 'managementReportSection') void loadTechnicalOperations({includeLegacy:true});
    if (button.dataset.target === 'broadcastStudioSection') void loadBroadcastStudio();
    if (button.dataset.target === 'complaintSection') void loadComplaints();
  });
});
function setMobileNavigation(open) {
  const layout = document.querySelector('.app-layout');
  const trigger = $('mobileNavToggle');
  if (!layout) return;
  layout.classList.toggle('sidebar-open', Boolean(open));
  trigger?.setAttribute('aria-expanded', String(Boolean(open)));
  trigger?.setAttribute('aria-label', open ? 'Close navigation menu' : 'Open navigation menu');
  const icon = trigger?.querySelector('.mobile-nav-trigger-icon');
  if (icon) icon.textContent = open ? '✕' : '☰';
}
$('sidebarToggle')?.addEventListener('click', () => {
  const layout = document.querySelector('.app-layout');
  if (window.matchMedia('(max-width: 760px)').matches) {
    setMobileNavigation(!layout.classList.contains('sidebar-open'));
  } else {
    layout.classList.toggle('sidebar-collapsed');
  }
});
$('mobileNavToggle')?.addEventListener('click', () => {
  const layout = document.querySelector('.app-layout');
  setMobileNavigation(!layout?.classList.contains('sidebar-open'));
});
$('mobileNavBackdrop')?.addEventListener('click', () => setMobileNavigation(false));
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') setMobileNavigation(false);
});
document.querySelector('.nav-button[data-target="overviewTop"]')?.addEventListener('click',()=>{setTimeout(()=>void loadBroadcastDisplay(),100);});
initPortalCommandBar();
initBroadcastModule();
window.setInterval(()=>{if(user)void loadBroadcastDisplay();},60000);
// Compact package selector. Hidden per-package inputs preserve the existing database write format.
$('packageSelect').innerHTML = '<option value="">Choose a package</option>' + names.map((n,i) => `<option value="${i}">${esc(n)}</option>`).join('');
$('packages').innerHTML = names.map((n,i) => `<input type="hidden" id="p${i}" value="0">`).join('') + '<p class="package-empty">No packages added yet. You can submit without package sales.</p>';
function renderSelectedPackages() {
  const selected = names.map((name,i)=>({name,qty:Number($('p'+i).value||0),i})).filter(x=>x.qty>0);
  $('packages').innerHTML = names.map((n,i)=>`<input type="hidden" id="p${i}" value="${Number($('p'+i)?.value||0)}">`).join('') + (selected.length ? selected.map(x=>`<div class="selected-package-row"><span>${esc(x.name)}</span><strong>Qty: ${x.qty}</strong><button type="button" class="remove-package" data-index="${x.i}" aria-label="Remove ${esc(x.name)}">Remove</button></div>`).join('') : '<p class="package-empty">No packages added yet. You can submit without package sales.</p>');
  $('packageCountBadge').textContent = `${selected.length} package${selected.length===1?'':'s'} added`;
}
function addSelectedPackage() {
  const index = $('packageSelect').value;
  const qty = Number($('packageQuantity').value);
  if(index==='') { msg('salesMsg','Please select a package first.'); return; }
  if(!Number.isInteger(qty) || qty<1) { msg('salesMsg','Enter a valid package quantity.'); return; }
  const field=$('p'+Number(index)); field.value=String(Number(field.value||0)+qty);
  $('packageSelect').value=''; $('packageQuantity').value='1'; msg('salesMsg','Package added.',true); renderSelectedPackages();
}
$('addPackage').addEventListener('click',addSelectedPackage);
$('packages').addEventListener('click',e=>{const b=e.target.closest('.remove-package');if(!b)return;$('p'+Number(b.dataset.index)).value='0';renderSelectedPackages();});
const ready = SUPABASE_URL.startsWith('https://') && !SUPABASE_URL.includes('PASTE_') && SUPABASE_PUBLISHABLE_KEY.startsWith('sb_publishable_') && !SUPABASE_PUBLISHABLE_KEY.includes('PASTE_');
function msg(id, s, ok=false) { $(id).textContent = s; $(id).style.color = ok ? '#16764a' : '#a21d37'; }
function show(id, v) { $(id).classList.toggle('hidden', !v); }
function refreshSidebarVisibility() {
  document.querySelectorAll('.nav-button[data-target]').forEach(button => {
    const target = $(button.dataset.target);
    button.classList.toggle('nav-hidden', !target || target.classList.contains('hidden'));
  });
}
function money(n) { return new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:0}).format(Number(n||0)); }
function esc(s) { return String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function monthStart(dateString=today) { return `${dateString.slice(0,7)}-01`; }
function daysLeftInclusive(dateString=today) { const [y,m,d] = dateString.split('-').map(Number); return Math.max(1, new Date(y,m,0).getDate() - d); }
function countWorkingDays(startDate, endDate) {
  if (endDate < startDate) return 0;
  const [sy,sm,sd]=startDate.split('-').map(Number);
  const [ey,em,ed]=endDate.split('-').map(Number);
  const cursor=new Date(sy,sm-1,sd), end=new Date(ey,em-1,ed);
  let count=0;
  while(cursor<=end) { if(cursor.getDay()!==0) count++; cursor.setDate(cursor.getDate()+1); }
  return count;
}
function monthEnd(dateString=today) {
  const [y,m]=dateString.split('-').map(Number);
  return `${y}-${String(m).padStart(2,'0')}-${String(new Date(y,m,0).getDate()).padStart(2,'0')}`;
}
function workingDaysRemaining(dateString=today) { return countWorkingDays(dateString,monthEnd(dateString)); }
function workingDaysElapsed(dateString=today) { return countWorkingDays(monthStart(dateString),dateString); }
function branchPaceState(ratio, achieved) {
  if (achieved) return {cls:'pace-green',emoji:'🏆',badge:'🏆 Target achieved',message:'Outstanding work! Your monthly target is achieved. Maintain quality and consistency.'};
  if (ratio>=1) return {cls:'pace-green',emoji:'🟢',badge:'🟢 On track',message:'Great work! Your branch is on track with the expected monthly pace.'};
  if (ratio>=.85) return {cls:'pace-blue',emoji:'👍',badge:'🔵 Almost on track',message:'Good progress. A little extra effort will bring the branch back on track.'};
  if (ratio>=.70) return {cls:'pace-yellow',emoji:'⚡',badge:'🟡 Needs a push',message:'Your branch is behind the expected pace. Focus on patient follow-ups and daily conversions.'};
  return {cls:'pace-red',emoji:'🚨',badge:'🔴 Attention needed',message:"Immediate attention needed. Work together on patient follow-ups and today's sales target."};
}
function fmtPct(n) { return `${(Number(n)||0).toFixed(1)}%`; }

if (!ready) {
  show('setup', true); msg('loginMsg','Add your Project URL and publishable key to src/config.js.');
} else {
  db = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
  $('inventoryRefresh')?.addEventListener('click', loadInventoryModule);
  $('inventoryOpeningRefresh')?.addEventListener('click', () => void loadInventoryOpeningStock());
  $('inventoryOpeningRows')?.addEventListener('click', handleInventoryOpeningAction);
  $('inventorySubmitClosing')?.addEventListener('click', submitInventoryClosing);
  document.addEventListener('click',async e=>{const b=e.target.closest('[data-recon-review]');if(!b)return;const note=prompt('Management review note (optional):','')||'';const {error}=await db.rpc('inventory_review_closing_reconciliation',{p_id:b.dataset.reconId,p_action:b.dataset.reconReview,p_notes:note});if(error){inventorySetMessage(error.message);return;}await loadInventoryCosting();inventorySetMessage('Closing-stock reconciliation '+b.dataset.reconReview+'.',true);});
$('inventorySubmitTestCounts')?.addEventListener('click', submitInventoryTestCounts);
  $('inventoryAsOfDate')?.addEventListener('change',()=>loadInventoryModule());
  $('inventoryItemForm')?.addEventListener('submit', saveInventoryItem);
  $('inventoryItemRows')?.addEventListener('click', handleInventoryItemAction);
  $('inventoryAddItemToggle')?.addEventListener('click', () => { const form=$('inventoryItemForm'); if(!form)return; form.classList.toggle('hidden'); if(!form.classList.contains('hidden')) $('inventoryItemName')?.focus(); });
  $('inventoryItemSearch')?.addEventListener('input', () => { inventoryItemPage=0; renderInventoryItemMaster(); });
  $('inventoryItemCategoryFilter')?.addEventListener('change', () => { inventoryItemPage=0; renderInventoryItemMaster(); });
  $('inventoryItemPageSize')?.addEventListener('change', () => { inventoryItemPage=0; renderInventoryItemMaster(); });
  $('inventoryItemPrev')?.addEventListener('click', () => { inventoryItemPage=Math.max(0,inventoryItemPage-1); renderInventoryItemMaster(); });
  $('inventoryItemNext')?.addEventListener('click', () => { inventoryItemPage+=1; renderInventoryItemMaster(); });
  $('inventoryItemCancel')?.addEventListener('click', resetInventoryItemForm);
  $('inventoryAssignmentForm')?.addEventListener('submit', saveInventoryAssignment);
  $('inventoryPurchaseForm')?.addEventListener('submit', submitInventoryPurchase);
  $('inventoryInvoiceForm')?.addEventListener('submit', submitSupplierInvoice);
  $('inventoryInvoiceAddExisting')?.addEventListener('click',()=>addSupplierInvoiceLine(false));
  $('inventoryInvoiceAddNew')?.addEventListener('click',()=>addSupplierInvoiceLine(true));
  $('inventoryInvoiceLines')?.addEventListener('input',updateSupplierInvoiceDraft);
  $('inventoryInvoiceLines')?.addEventListener('change',updateSupplierInvoiceDraft);
  $('inventoryInvoiceLines')?.addEventListener('click',e=>{const b=e.target.closest('[data-invoice-remove]');if(b){inventoryInvoiceDraftLines=inventoryInvoiceDraftLines.filter(x=>x.key!==Number(b.dataset.invoiceRemove));renderSupplierInvoiceDraft();}});
  $('inventoryInvoiceApprovalRows')?.addEventListener('click',handleSupplierInvoiceAction);
  document.addEventListener('input', handleApprovedInvoiceEditorInput);
  document.addEventListener('change', handleApprovedInvoiceEditorInput);
  document.addEventListener('click', handleApprovedInvoiceEditorClick);
  $('inventoryMovementForm')?.addEventListener('submit', saveInventoryMovement);
  $('inventoryMovementSearch')?.addEventListener('input', () => { inventoryMovementPage=0; renderInventoryManagement(); });
  $('inventoryMovementPageSize')?.addEventListener('change', () => { inventoryMovementPage=0; renderInventoryManagement(); });
  $('inventoryMovementPrev')?.addEventListener('click', () => { inventoryMovementPage=Math.max(0,inventoryMovementPage-1); renderInventoryManagement(); });
  $('inventoryMovementNext')?.addEventListener('click', () => { inventoryMovementPage+=1; renderInventoryManagement(); });
  $('inventoryPurchaseRows')?.addEventListener('click', handleInventoryRequestAction);
  $('inventoryBranchFilter')?.addEventListener('change', () => { inventoryAssignmentPage=0; renderInventoryManagement(); });
  $('inventoryAssignmentSearch')?.addEventListener('input', () => { inventoryAssignmentPage=0; renderInventoryManagement(); });
  $('inventoryAssignmentPageSize')?.addEventListener('change', () => { inventoryAssignmentPage=0; renderInventoryManagement(); });
  $('inventoryAssignmentPrev')?.addEventListener('click', () => { inventoryAssignmentPage=Math.max(0,inventoryAssignmentPage-1); renderInventoryManagement(); });
  $('inventoryAssignmentNext')?.addEventListener('click', () => { inventoryAssignmentPage+=1; renderInventoryManagement(); });
  $('inventoryTestCountRows')?.addEventListener('input', event => { const search=event.target.closest('#inventoryTestCountSearch'); if(search){const nextValue=search.value;const cursor=search.selectionStart;inventoryTestCountSearch=nextValue;inventoryTestCountPage=0;renderInventoryStaff();const restored=$('inventoryTestCountSearch');if(restored){restored.focus({preventScroll:true});try{restored.setSelectionRange(cursor,cursor);}catch(_){}}return;} const input=event.target.closest('[data-inventory-test-count]'); if(!input)return; inventoryTestCountDrafts.set(String(input.dataset.testId),input.value); const capacityInfo=inventoryMappedTestCapacity(profile?.branch_id,input.dataset.testId); const cap=capacityInfo.capacity; const out=document.querySelector(`[data-test-capacity="${input.dataset.testId}"]`); if(out&&cap!==null){out.textContent=capacityInfo.reason;out.className=`inventory-test-capacity ${cap<=5?'critical':cap<=20?'low':''}`;if(cap<=0)input.value='';input.disabled=!capacityInfo.ready;input.max=String(Math.max(0,cap));} });
  $('inventoryTestCountRows')?.addEventListener('click', event => { const btn=event.target.closest('[data-test-count-page]'); if(!btn)return; inventoryTestCountPage=Math.max(0,Number(btn.dataset.testCountPage)||0); renderInventoryStaff(); });
  $('inventoryTestMappingForm')?.addEventListener('submit', saveInventoryTestMapping);
  $('inventoryTestMappingRows')?.addEventListener('click', handleInventoryTestMappingAction);
  $('inventoryMappingSearch')?.addEventListener('input', () => { inventoryMappingPage=0; renderInventoryTestMappings(); });
  $('inventoryMappingPageSize')?.addEventListener('change', () => { inventoryMappingPage=0; renderInventoryTestMappings(); });
  $('inventoryMappingPrev')?.addEventListener('click', () => { inventoryMappingPage=Math.max(0,inventoryMappingPage-1); renderInventoryTestMappings(); });
  $('inventoryMappingNext')?.addEventListener('click', () => { inventoryMappingPage+=1; renderInventoryTestMappings(); });
  $('inventoryMapAddReagent')?.addEventListener('click',()=>addInventoryMapReagentRow());
  $('inventoryMapReagentRows')?.addEventListener('click',event=>{const remove=event.target.closest('[data-map-reagent-remove]');if(remove){const rows=$('inventoryMapReagentRows');if(rows.children.length>1)remove.closest('.inventory-map-reagent-row').remove();else inventorySetMessage('At least one reagent row is required.');}});
  $('inventoryMapReagentRows')?.addEventListener('change',event=>{const select=event.target.closest('[data-map-reagent-item]');if(!select)return;const item=inventoryItemsCache.find(i=>String(i.id)===select.value);const unit=select.closest('.inventory-map-reagent-row')?.querySelector('[data-map-reagent-unit]');if(unit)unit.value=item?inventoryUnitLabel(item.unit):'';});
  $('inventoryRequestItem')?.addEventListener('change', () => { const a=inventoryAssignmentsCache.find(x=>String(x.item_id)===$('inventoryRequestItem').value); const unit=a?.inventory_items?.unit||inventoryItemsCache.find(i=>String(i.id)===$('inventoryRequestItem').value)?.unit; $('inventoryRequestQty').step=['nos','tests'].includes(String(unit).toLowerCase())?'1':'0.001'; });
  $('inventoryMovementItem')?.addEventListener('change', () => { const item=inventoryItemsCache.find(i=>String(i.id)===$('inventoryMovementItem').value); $('inventoryMovementQty').step=['nos','tests'].includes(String(item?.unit).toLowerCase())?'1':'0.001'; });
  $('inventoryAsOfDate') && ($('inventoryAsOfDate').value = today);
  $('inventoryInvoiceDate') && ($('inventoryInvoiceDate').value = today);
  $('inventoryMovementDate') && ($('inventoryMovementDate').value = today);

  db.auth.onAuthStateChange((ev,s) => { if (s?.user) setTimeout(() => load(s.user),0); else loggedOut(); });
  db.auth.getSession().then(({data}) => { if (data.session?.user) load(data.session.user); });
  $('loginForm').onsubmit = async e => { e.preventDefault(); msg('loginMsg','Signing in…'); const {error} = await db.auth.signInWithPassword({email:$('email').value.trim(),password:$('password').value}); if (error) msg('loginMsg',error.message); };
  $('forgot').onclick = async () => { const email=$('email').value.trim(); if(!email){msg('loginMsg','Enter your email first.');return;} const {error}=await db.auth.resetPasswordForEmail(email,{redirectTo:location.origin+location.pathname}); msg('loginMsg',error?error.message:'If the account exists, password reset instructions will be sent.'); };
  $('logout').onclick = () => db.auth.signOut();
  $('refresh').onclick = () => { if (user) load(user); };
  $('applyPerformanceMonth').onclick = async () => { if(user){ await loadReports(); if(profile.role!=='branch_staff'){ await loadBranchAnalytics(); await loadTargetDashboard(); await loadManagementExecutiveDashboard(); } } };
  $('performanceMonth').addEventListener('change', () => { if(user) $('applyPerformanceMonth').click(); });
  $('overviewRefresh').onclick = () => { if (user) loadReports(); };
  $('overviewDashboard').addEventListener('click', event => {
    const period=event.target.closest('[data-overview-period]');
    const network=event.target.closest('[data-overview-network]');
    const branchExpand=event.target.closest('[data-overview-branch-expand]');
    const action=event.target.closest('[data-overview-target]');
    const series=event.target.closest('[data-overview-series]');
    if(period){overviewPeriod=period.dataset.overviewPeriod;$('overviewDashboard').querySelectorAll('[data-overview-period]').forEach(b=>b.classList.toggle('active',b===period));renderOverview();}
    if(network){overviewNetwork=network.dataset.overviewNetwork;$('overviewDashboard').querySelectorAll('[data-overview-network]').forEach(b=>b.classList.toggle('active',b===network));renderOverview();}
    if(branchExpand){overviewBranchesExpanded=!overviewBranchesExpanded;renderOverview();}
    if(series){const key=series.dataset.overviewSeries;overviewChartVisible[key]=!overviewChartVisible[key];renderOverview();}
    if(action){const target=$(action.dataset.overviewTarget);if(target&&!target.classList.contains('hidden')){target.scrollIntoView({behavior:'smooth',block:'start'});}}
  });
  $('financialUploadBtn').onclick = uploadFinancialPdf;
  $('financialAnalysisRefresh').onclick = loadFinancialManagementAnalysis;
  $('financialAnalysisFrom').onchange = loadFinancialManagementAnalysis;
  $('financialAnalysisTo').onchange = loadFinancialManagementAnalysis;
  $('financialAnalysisNetwork').onchange = () => { $('financialAnalysisBranch').value='ALL'; loadFinancialManagementAnalysis(); };
  $('financialAnalysisBranch').onchange = renderFinancialManagementAnalysis;
  $('financialPlannedDistribution').oninput = renderFinancialManagementAnalysis;
  $('financialAnalysisCsv').onclick = exportFinancialAnalysisCsv;
  $('financialAnalysisPrint').onclick = () => window.print();
  $('financialRefresh').onclick = loadFinancialReports;
  $('financialStatusFilter').onchange = loadFinancialReports;
  $('financialCloseReview').onclick = () => $('financialReviewPanel').classList.add('hidden');
  $('financialSaveMapping').onclick = saveFinancialMappings;
  $('financialApprove').onclick = approveFinancialReport;
  $('financialReportRows').addEventListener('click', event => { const b=event.target.closest('[data-financial-review]'); if(b) openFinancialReview(b.dataset.financialReview); });
  $('financialLineRows').addEventListener('change', event => { const el=event.target; if(el.matches('[data-financial-category],[data-financial-behaviour],[data-financial-variable-share]')) updateFinancialLinePreview(); });
  // Review button and Enter-key handlers are attached before auth initialization.
  $('salesConfirmModal').setAttribute('aria-hidden','true');
  $('closeSalesConfirm').onclick = closeSalesConfirmation;
  $('editSalesReport').onclick = closeSalesConfirmation;
  $('confirmSalesSubmit').onclick = () => submitConfirmedSales();
  $('cancelCorrection').onclick = () => cancelReportCorrection();
  $('generateReport').onclick = generateManagementReport;
  $('copyReport').onclick = copyManagementReport;
  $('downloadReport').onclick = downloadManagementReport;
  $('complianceDate').value = today;
  $('complianceDate').addEventListener('change', () => renderCompliance(reports));
  $('copyCompliance').onclick = copyComplianceSummary;
  $('complianceSearch').addEventListener('input', renderComplianceTable);
  $('complianceSection').addEventListener('click', event => {
    const filter=event.target.closest('[data-compliance-network]');
    if(!filter) return;
    complianceNetworkFilter=filter.dataset.complianceNetwork;
    $('complianceSection').querySelectorAll('[data-compliance-network]').forEach(btn=>btn.classList.toggle('active',btn===filter));
    renderComplianceTable();
  });
  $('employeeRefresh').onclick = loadEmployeeModule;
  $('complaintRefresh')?.addEventListener('click', loadComplaints);
  $('complaintCreateForm')?.addEventListener('submit', createComplaint);
  $('complaintStatusFilter')?.addEventListener('change', renderComplaints);
  $('complaintBranchFilter')?.addEventListener('change', renderComplaints);
  $('complaintRows')?.addEventListener('click', handleComplaintAction);
  $('complaintActionBody')?.addEventListener('click', handleComplaintAction);
  $('complaintActionBody')?.addEventListener('submit', handleComplaintAction);

  // Employee task controls are not rendered in every role-specific portal view.
  // Bind only when the corresponding element exists so one missing task control
  // cannot abort initialization of daily sales and other modules.
  if ($('employeeTasksRefresh')) $('employeeTasksRefresh').onclick = loadEmployeeTasks;
  if ($('employeeTaskForm')) $('employeeTaskForm').onsubmit = createEmployeeTask;
  if ($('taskStatusFilter')) $('taskStatusFilter').addEventListener('change', loadEmployeeTasks);
  if ($('employeeTaskRows')) $('employeeTaskRows').addEventListener('click', handleEmployeeTaskAction);
  $('userAccessRefresh').onclick = loadPortalUsers;
  $('branchTargetMonth').addEventListener('change', loadBranchTargetEditor);
  $('dailySalesRefresh').onclick = loadDailyBranchSales;
  $('correctionRefresh').onclick = loadCorrectionReports;
  $('correctionDate').addEventListener('change', loadCorrectionReports);
  $('correctionBranch').addEventListener('change', loadCorrectionReports);
  $('correctionRows').addEventListener('click', async event => {
    const editBtn=event.target.closest('[data-correction-edit]');
    const historyBtn=event.target.closest('[data-correction-history]');
    if(editBtn) await beginEditReport(editBtn.dataset.correctionEdit);
    if(historyBtn) await viewReportHistory(historyBtn.dataset.correctionHistory);
  });
  const cancelCorrectionButton = $('cancelCorrection');
  if (cancelCorrectionButton) cancelCorrectionButton.onclick = cancelReportCorrection;
  $('analyticsRefresh').onclick = loadBranchAnalytics;
  $('targetDashboardMonth').value = today.slice(0,7);
  $('targetDashboardRefresh').onclick = loadTargetDashboard;
  $('targetDashboardMonth').addEventListener('change', loadTargetDashboard);
  $('historicalBranchMonth')?.addEventListener('change', renderHistoricalBranchComparison);
  $('historicalBranchNetwork')?.addEventListener('change', renderHistoricalBranchComparison);
  $('targetDashboardNetwork').addEventListener('change', renderTargetDashboard);
  $('monthlyTargetNetwork').addEventListener('change', renderMonthlyTargetRows);
  $('monthlyTargetSort').addEventListener('change', renderMonthlyTargetRows);
  $('execDashboardMonth').value = today.slice(0,7);
  $('execDashboardRefresh').onclick = loadManagementExecutiveDashboard;
  $('execDashboardMonth').addEventListener('change', loadManagementExecutiveDashboard);
  $('execDashboardNetwork').addEventListener('change', renderManagementExecutiveDashboard);
  $('execDashboardExport').onclick = exportManagementExecutiveCSV;
  $('analyticsPeriod').addEventListener('change', loadBranchAnalytics);
  $('analyticsNetwork').addEventListener('change', renderBranchAnalytics);
  $('analyticsRows').addEventListener('click', event => {
    const button = event.target.closest('[data-analytics-branch]');
    if (button) renderBranchDrilldown(button.dataset.analyticsBranch);
  });
  $('analyticsDetailClose').onclick = () => $('analyticsDrilldown').classList.add('hidden');
  $('branchTargetNetwork').addEventListener('change', renderBranchTargetEditorRows);
  $('saveBranchTargets').onclick = saveBranchTargets;
  $('portalUserForm').onsubmit = createPortalUser;
  $('portalRole').addEventListener('change', updatePortalBranchVisibility);
// Sidebar navigation
document.querySelectorAll('.nav-button').forEach(button => {
  button.addEventListener('click', () => {
    const targetId = button.dataset.target;
    const target = document.getElementById(targetId);

    if (!target) {
      alert('Section not found: ' + targetId);
      return;
    }

    // Hide all main content panels
    document.querySelectorAll(
      '#app > .card, #app > section, #app > .heading, #app > .stats, #app > .executive-grid'
    ).forEach(section => section.classList.add('hidden'));

    // Show the selected panel
    target.classList.remove('hidden');

    // Highlight the selected sidebar button
    document.querySelectorAll('.nav-button').forEach(btn => {
      btn.classList.remove('active');
    });
    button.classList.add('active');

    // Return to the top of the page
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });
});
  $('employeeForm').onsubmit = addEmployee;
  $('employeeRows')?.addEventListener('click', handleEmployeeDirectoryAction);
  $('employeeCancelEdit')?.addEventListener('click',()=>{employeeEditingId=null;$('employeeForm').reset();$('employeeFormTitle').textContent='Add employee';$('employeeSubmitButton').textContent='Add employee';$('employeeCancelEdit').classList.add('hidden');});
  $('activityForm').onsubmit = submitEmployeeActivity;
  $('employeeTargetForm').onsubmit = saveEmployeeTarget;
  $('targetEmployee').addEventListener('change', loadSelectedEmployeeTarget);
  $('targetMonth').addEventListener('change', loadSelectedEmployeeTarget);
  $('targetMonth').value = new Date().toISOString().slice(0,7);
  $('activityDate').value = today;
}

// ---------------- Session inactivity protection ----------------
// Log out after 60 minutes without genuine user interaction. Background
// polling/API responses do not reset this timer, so an unattended tab cannot
// remain active just because the dashboard is refreshing itself.
const PORTAL_IDLE_LIMIT_MS = 60 * 60 * 1000;
const PORTAL_IDLE_WARNING_MS = 5 * 60 * 1000;
let portalIdleTimer = null, portalIdleCountdown = null, portalIdleDeadline = 0;
let portalIdleLastPointerMove = 0, portalIdleWarning = null;
function ensurePortalIdleWarning() {
  if (portalIdleWarning) return portalIdleWarning;
  const panel=document.createElement('div');
  panel.id='portalIdleWarning';
  panel.setAttribute('role','alertdialog');
  panel.setAttribute('aria-modal','true');
  panel.setAttribute('aria-labelledby','portalIdleTitle');
  panel.style.cssText='position:fixed;inset:0;z-index:100000;display:none;align-items:center;justify-content:center;padding:20px;background:rgba(10,18,32,.58);';
  panel.innerHTML=`<div style="width:min(440px,100%);padding:24px;border-radius:18px;background:#fff;color:#172033;box-shadow:0 22px 70px rgba(0,0,0,.25);font-family:inherit"><div style="font-size:12px;font-weight:800;letter-spacing:.08em;color:#b45309">SESSION SECURITY</div><h2 id="portalIdleTitle" style="margin:8px 0;font-size:22px">Are you still working?</h2><p style="margin:0 0 12px;color:#526071;line-height:1.5">You have been inactive. For security, you will be logged out in <strong id="portalIdleCountdown">05:00</strong>.</p><div style="display:flex;gap:10px;flex-wrap:wrap"><button type="button" id="portalIdleStay" style="border:0;border-radius:10px;padding:11px 18px;background:#087a55;color:white;font-weight:700;cursor:pointer">Stay logged in</button><button type="button" id="portalIdleLogout" style="border:1px solid #d6dce5;border-radius:10px;padding:11px 18px;background:white;color:#263244;font-weight:600;cursor:pointer">Log out now</button></div></div>`;
  document.body.appendChild(panel);
  panel.querySelector('#portalIdleStay').addEventListener('click',resetPortalIdleTimer);
  panel.querySelector('#portalIdleLogout').addEventListener('click',()=>void portalIdleLogout('manual'));
  portalIdleWarning=panel;
  return panel;
}
function hidePortalIdleWarning(){
  if(portalIdleWarning)portalIdleWarning.style.display='none';
  if(portalIdleCountdown){clearInterval(portalIdleCountdown);portalIdleCountdown=null;}
}
function resetPortalIdleTimer(){
  if(!user)return;
  if(portalIdleTimer)clearTimeout(portalIdleTimer);
  hidePortalIdleWarning();
  portalIdleDeadline=Date.now()+PORTAL_IDLE_LIMIT_MS;
  portalIdleTimer=setTimeout(showPortalIdleWarning,PORTAL_IDLE_LIMIT_MS-PORTAL_IDLE_WARNING_MS);
}
function showPortalIdleWarning(){
  if(!user)return;
  const panel=ensurePortalIdleWarning();
  portalIdleDeadline=Date.now()+PORTAL_IDLE_WARNING_MS;
  panel.style.display='flex';
  const update=()=>{
    const remaining=Math.max(0,portalIdleDeadline-Date.now());
    const minutes=String(Math.floor(remaining/60000)).padStart(2,'0');
    const seconds=String(Math.floor((remaining%60000)/1000)).padStart(2,'0');
    const label=panel.querySelector('#portalIdleCountdown');if(label)label.textContent=`${minutes}:${seconds}`;
    if(remaining<=0){clearInterval(portalIdleCountdown);portalIdleCountdown=null;void portalIdleLogout('idle');}
  };
  update();
  if(portalIdleCountdown)clearInterval(portalIdleCountdown);
  portalIdleCountdown=setInterval(update,1000);
}
async function portalIdleLogout(reason='idle'){
  if(portalIdleTimer)clearTimeout(portalIdleTimer);
  if(portalIdleCountdown)clearInterval(portalIdleCountdown);
  portalIdleTimer=null;portalIdleCountdown=null;hidePortalIdleWarning();
  if(reason==='idle')msg('loginMsg','You were logged out after 60 minutes of inactivity. Please sign in again.');
  if(db)await db.auth.signOut();
}
function startPortalInactivityTracking(){
  resetPortalIdleTimer();
  if(document.documentElement.dataset.portalIdleTracking==='1')return;
  document.documentElement.dataset.portalIdleTracking='1';
  const activity=()=>{if(user)resetPortalIdleTimer();};
  ['pointerdown','keydown','touchstart','wheel','scroll'].forEach(type=>document.addEventListener(type,activity,{passive:true,capture:true}));
  document.addEventListener('pointermove',()=>{const now=Date.now();if(now-portalIdleLastPointerMove>15000){portalIdleLastPointerMove=now;activity();}},{passive:true});
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&user&&portalIdleDeadline&&Date.now()>=portalIdleDeadline)void portalIdleLogout('idle');});
}
function stopPortalInactivityTracking(){
  if(portalIdleTimer)clearTimeout(portalIdleTimer);
  if(portalIdleCountdown)clearInterval(portalIdleCountdown);
  portalIdleTimer=null;portalIdleCountdown=null;portalIdleDeadline=0;hidePortalIdleWarning();
}

function loggedOut() { stopPortalInactivityTracking(); user=null; profile=null; show('login',true); show('app',false); show('userTools',false); show('userAccessSection',false); }

async function load(u) {
  if (!db || !u) return;
  user=u;
  console.info('[Portal login] Checking profile for authenticated user:', u.id);
  const {data:p,error} = await db.from('profiles')
    .select('user_id,full_name,role,branch_id,active')
    .eq('user_id',u.id)
    .maybeSingle();

  if (error) {
    console.error('[Portal login] Profile query failed:', {
      authUserId: u.id,
      code: error.code || null,
      message: error.message || null,
      details: error.details || null,
      hint: error.hint || null
    });
    msg('loginMsg', `Unable to read your portal profile: ${error.message || 'Unknown Supabase error'}${error.code ? ` (code: ${error.code})` : ''}. Check browser console for details.`);
    return;
  }
  if (!p) {
    console.error('[Portal login] No profile row returned for authenticated user:', u.id);
    msg('loginMsg', `No profile row was returned for this login (auth UID: ${u.id}). Ask Admin to verify that profiles.user_id matches this Auth user.`);
    return;
  }
  if (p.active !== true) {
    console.warn('[Portal login] Profile exists but is inactive:', { authUserId: u.id, profile: p });
    msg('loginMsg', 'Your portal profile is inactive. Ask Admin to activate it.');
    return;
  }
  if (!p.role) {
    console.error('[Portal login] Active profile has no role:', { authUserId: u.id, profile: p });
    msg('loginMsg', 'Your portal profile has no role assigned. Ask Admin to update it.');
    return;
  }
  console.info('[Portal login] Profile loaded:', {
    authUserId: u.id,
    profileUserId: p.user_id,
    role: p.role,
    branchId: p.branch_id,
    active: p.active
  });
  profile=p; $('app').dataset.role = p.role;
  const automationPanel=$('b2cB2bAutomationPanel');
  if(automationPanel)automationPanel.classList.toggle('hidden',!['admin','management'].includes(String(p.role||'').trim().toLowerCase()));
  document.querySelector('.instrument-nav')?.classList.toggle('hidden',!['admin','management','technical_head','branch_staff'].includes(String(p.role||'').toLowerCase()));
  const {data:b,error:be} = await db.from('branches').select('id,branch_name,network,active').eq('active',true).order('branch_name');
  if(be) { msg('loginMsg',be.message); return; }
  branches=b||[];
  b2cPrepareBranchOptions();
  const b2cRoleAllowed=['admin','management','branch_staff'].includes(String(p.role||'').toLowerCase());
  // Keep the target section itself available so refreshSidebarVisibility()
  // does not hide the B2C navigation item for branch staff.
  show('b2cSection', b2cRoleAllowed);
  document.querySelector('.nav-button[data-target="b2cSection"]')?.classList.toggle('hidden',!b2cRoleAllowed);
  $('who').textContent=p.full_name+' · '+p.role;
  // Load exact group rank immediately; do not make it depend on the rest of loadReports().
  if (p.role === 'branch_staff') {
    const rankValue = $('branchRankValue');
    const rankGap = $('branchRankGap');
    if (rankValue) rankValue.textContent = '…';
    if (rankGap) rankGap.textContent = 'Checking group position…';
  }
  // Load the same group Top 5 for management and branch-staff views.
  // The RPC returns only the permitted leaderboard fields plus the caller's rank metadata.
  void loadTop5BranchLeaderboard();
  if (p.role === 'admin') {
  $('portalBranch').innerHTML = branches.map(b => '<option value="' + b.id + '">' + esc(b.network) + ' - ' + esc(b.branch_name) + '</option>').join('');
    updatePortalBranchVisibility();
  }
  show('login',false); show('app',true); show('userTools',true);
  startPortalInactivityTracking();
  if (String(p.role||'').toLowerCase()==='collection_staff') {
    document.querySelectorAll('.nav-button[data-target]').forEach(btn=>btn.classList.toggle('hidden',btn.dataset.target!=='collectionStaffSection'));
    document.querySelector('.collection-staff-nav')?.classList.remove('hidden');
    document.querySelectorAll('.app-content > section, .app-content > div').forEach(el=>{ if(el.id!=='collectionStaffSection' && el.id!=='portalCommandBar') el.classList.add('portal-view-hidden'); });
    show('collectionStaffSection',true); setPortalView('collectionStaffSection');
    $('title').textContent='My collection work'; $('subtitle').textContent='Assigned samples and collection updates';
    await loadCollectionStaffPortal();
    return;
  }
  document.querySelector('.collection-staff-nav')?.classList.add('hidden');
  setPortalView('overviewTop'); show('entry',p.role==='branch_staff');
  if(p.role==='employee'){ document.querySelectorAll('.nav-button').forEach(btn=>{const target=btn.dataset.target;btn.classList.toggle('hidden',!['employeeSection','complaintSection'].includes(target));}); document.querySelectorAll('main > section.card').forEach(sec=>{if(!['employeeSection','complaintSection'].includes(sec.id))sec.classList.add('hidden');}); show('employeeSection',true); show('complaintSection',true); }
  show('correctionBranchWrap',p.role!=='branch_staff');
  if(p.role==='branch_staff') $('correctionBranch').innerHTML='';
  else $('correctionBranch').innerHTML='<option value=>All permitted branches</option>'+branches.map(b=>`<option value="${esc(b.id)}">${esc(b.network)} - ${esc(b.branch_name)}</option>`).join('');
  show('managementReportSection',p.role!=='branch_staff');
  show('branchAnalyticsSection',p.role!=='branch_staff');
  show('targetDashboardSection',p.role!=='branch_staff');
  show('managementExecutiveSection',p.role!=='branch_staff');
  const canManageBroadcast = ['admin','management'].includes(String(p.role||'').toLowerCase());
  document.querySelector('.broadcast-nav')?.classList.toggle('hidden',!canManageBroadcast);
  if (canManageBroadcast) populateBroadcastBranchOptions();
  void loadBroadcastDisplay();
  const canViewFinancial = ['admin','management'].includes(String(p.role||'').toLowerCase());
  show('financialIntelligenceSection',canViewFinancial);
  document.querySelector('.financial-nav')?.classList.toggle('hidden',!canViewFinancial);
  document.querySelector('.quick-financial')?.classList.toggle('hidden',!canViewFinancial);
  document.querySelector('[data-quick-target="branchAnalyticsSection"]')?.classList.toggle('hidden',p.role==='branch_staff');
  renderPortalNotifications();
  if(canViewFinancial){ $('financialBranch').innerHTML='<option value="">Select branch</option>'+branches.map(b=>`<option value="${esc(b.id)}">${esc(b.network)} — ${esc(b.branch_name)}</option>`).join(''); $('financialPeriod').value=today.slice(0,7); $('financialAnalysisTo').value=today.slice(0,7); $('financialAnalysisFrom').value=`${today.slice(0,4)}-01`; await loadFinancialReports(); await loadFinancialManagementAnalysis(); }
  show('complianceSection',p.role!=='branch_staff');
  // User & Branch Access Management is visible only to the Super Admin.
  show('userAccessSection',p.role==='admin');
  show('branchTargetAdminSection',p.role==='admin');
  if(p.role==='admin') await loadBranchTargetEditor();
  show('inventorySection', true);
  await loadInventoryModule();
  show('b2bSection', true);
  await loadB2BModule();
  const canViewTechOps=['admin','management','technical_head','branch_staff'].includes(String(p.role||'').toLowerCase());
  document.querySelector('.technical-nav')?.classList.toggle('hidden',!canViewTechOps);
  show('technicalOperationsSection',canViewTechOps);
  // Technical Operations is loaded on first navigation, not during login.
  // This avoids downloading queue, TAT and B2C accountability history for users who never open the module.
  $('title').textContent = p.role === 'branch_staff' ? (branches.find(x => x.id === p.branch_id)?.branch_name || 'Branch') + ' daily entry' : 'Management consolidated report';
  $('subtitle').textContent=p.role==='branch_staff'?'Submit sales for your assigned branch':'Targets and sales totals from reports permitted for your account';
  await loadReports();
  $('correctionDate').value='';
  await loadCorrectionReports();
  refreshSidebarVisibility();
  if (p.role === 'admin') await loadPortalUsers();
  await loadEmployeeModule();
  // Make the Complaints section visible for every authenticated portal role.
  // It was previously left hidden, which also hid its sidebar navigation item.
  show('complaintSection', true);
  refreshSidebarVisibility();
  void loadComplaints();
  if (p.role !== 'branch_staff') { await loadBranchAnalytics(); await loadTargetDashboard(); await loadManagementExecutiveDashboard(); }
}



// ---------------- Collection staff mobile portal ----------------
let collectionStaffRows=[];
let collectionStaffSearchTerm='';
let collectionStaffBranchValue='all';
let collectionStaffStageValue='all';
function renderCollectionStaffGroups(){
  const host=$('collectionStaffCards'); if(!host)return;
  const q=collectionStaffSearchTerm.trim().toLowerCase();
  const filtered=collectionStaffRows.filter(r=>{
    const sender=branches.find(b=>Number(b.id)===Number(r.sender_branch_id))?.branch_name||'Sending branch';
    const matchesBranch=collectionStaffBranchValue==='all'||String(r.sender_branch_id)===collectionStaffBranchValue;
    const matchesStage=collectionStaffStageValue==='all'||r.lifecycle_stage===collectionStaffStageValue;
    const hay=[r.patient_name,r.request_no,r.request_date,sender].join(' ').toLowerCase();
    return matchesBranch&&matchesStage&&(!q||hay.includes(q));
  });
  const groups=new Map();
  filtered.forEach(r=>{const key=String(r.sender_branch_id);if(!groups.has(key))groups.set(key,[]);groups.get(key).push(r);});
  const branchEntries=[...groups.entries()].sort((a,b)=>{
    const an=branches.find(x=>String(x.id)===a[0])?.branch_name||'ZZZ';
    const bn=branches.find(x=>String(x.id)===b[0])?.branch_name||'ZZZ';
    return an.localeCompare(bn);
  });
  const count=$('collectionStaffResultCount');if(count)count.textContent=`${filtered.length} sample${filtered.length===1?'':'s'} shown`;
  const summary=$('collectionStaffBranchSummary');
  if(summary){
    const available=filtered.filter(r=>r.lifecycle_stage==='awaiting_collection').length;
    const claimed=filtered.filter(r=>r.lifecycle_stage==='assigned').length;
    const transit=filtered.filter(r=>r.lifecycle_stage==='in_transit').length;
    summary.innerHTML=`<span><strong>${branchEntries.length}</strong> branches</span><span><strong>${available}</strong> to collect</span><span><strong>${claimed}</strong> claimed</span><span><strong>${transit}</strong> in transit</span>`;
  }
  if(!filtered.length){host.innerHTML='<div class="collection-empty-state"><strong>No matching samples</strong><span>Try another branch, status or search term.</span></div>';return;}
  host.innerHTML=branchEntries.map(([branchId,items],groupIndex)=>{
    const branch=branches.find(b=>String(b.id)===branchId);
    const branchName=branch?.branch_name||'Sending branch';
    const network=branch?.network||'';
    const available=items.filter(r=>r.lifecycle_stage==='awaiting_collection').length;
    const claimed=items.filter(r=>r.lifecycle_stage==='assigned').length;
    const transit=items.filter(r=>r.lifecycle_stage==='in_transit').length;
    const cards=items.map(r=>{
      const sender=branchName;
      const centre=branches.find(b=>Number(b.id)===Number(r.processing_centre_id))?.branch_name||'Processing centre';
      const isAvailable=r.lifecycle_stage==='awaiting_collection';
      const isAssigned=r.lifecycle_stage==='assigned';
      const delay=Number(r.transit_delay_minutes||0);
      const status=isAvailable?'Available to collect':isAssigned?'Claimed by you':'In transit';
      const registered=r.created_at?new Date(r.created_at).toLocaleString('en-IN',{dateStyle:'short',timeStyle:'short'}):'—';
      const collected=r.collected_at?new Date(r.collected_at).toLocaleString('en-IN',{dateStyle:'short',timeStyle:'short'}):'';
      return `<article class="collection-compact-card"><div class="collection-card-topline"><span class="b2b-collection-chip ${delay>0?'delayed':''}">${status}</span>${delay>0?`<span class="b2b-collection-chip delayed">${delay} min delayed</span>`:''}</div><div class="collection-patient-line"><h4>${esc(r.patient_name||'Patient')}</h4><span class="collection-request-id">${esc(r.request_no||('#'+r.id))}</span></div><div class="collection-route-line"><span><small>SENDING BRANCH</small><strong>${esc(sender)}</strong></span><b aria-hidden="true">→</b><span><small>PROCESSING CENTRE</small><strong>${esc(centre)}</strong></span></div><div class="collection-time-line"><span>Registered ${esc(registered)}</span>${collected?`<span>Collected ${esc(collected)}</span>`:''}</div>${isAvailable?`<button type="button" class="collection-action-primary" data-collection-claim="${r.id}">Claim sample <span aria-hidden="true">→</span></button>`:isAssigned?`<button type="button" class="collection-action-primary" data-collection-mark="${r.id}">Mark as collected <span aria-hidden="true">✓</span></button>`:'<span class="collection-complete-label">Collection completed · In transit</span>'}</article>`;
    }).join('');
    return `<details class="collection-branch-group" ${groupIndex===0?'open':''}><summary><span class="collection-branch-name"><strong>${esc(branchName)}</strong><small>${esc(network)} · ${items.length} sample${items.length===1?'':'s'}</small></span><span class="collection-branch-counts">${available?`<i class="available">${available} to collect</i>`:''}${claimed?`<i class="claimed">${claimed} claimed</i>`:''}${transit?`<i class="transit">${transit} transit</i>`:''}</span><span class="collection-chevron" aria-hidden="true">⌄</span></summary><div class="collection-branch-cards">${cards}</div></details>`;
  }).join('');
}
async function loadCollectionStaffPortal(){
  const host=$('collectionStaffCards'); if(!host)return;
  host.innerHTML='<p class="collection-loading">Loading samples from your allocated routes…</p>';
  const {data,error}=await db.rpc('b2b_collection_staff_dashboard');
  if(error){host.innerHTML='';$('collectionStaffMessage').textContent=error.message||'Unable to load collection samples.';return;}
  const rows=data||[];collectionStaffRows=rows;
  const available=rows.filter(r=>r.lifecycle_stage==='awaiting_collection');
  const assigned=rows.filter(r=>r.lifecycle_stage==='assigned');
  const transit=rows.filter(r=>r.lifecycle_stage==='in_transit');
  const delayed=transit.filter(r=>Number(r.transit_delay_minutes||0)>0);
  $('collectionStaffGreeting').textContent=`Hello, ${profile?.full_name||'Collection Staff'}`;
  $('collectionStaffKpis').innerHTML=[[available.length,'Available to collect'],[assigned.length,'Claimed by me'],[transit.length,'In transit'],[delayed.length,'Delayed transit']].map(([n,l])=>`<article><strong>${n}</strong><span>${l}</span></article>`).join('');
  const branchFilter=$('collectionStaffBranchFilter');
  if(branchFilter){const previous=collectionStaffBranchValue;const ids=[...new Set(rows.map(r=>String(r.sender_branch_id)))];branchFilter.innerHTML='<option value="all">All sending branches</option>'+ids.map(id=>{const b=branches.find(x=>String(x.id)===id);return `<option value="${esc(id)}">${esc(b?.branch_name||'Sending branch')}</option>`;}).join('');branchFilter.value=ids.includes(previous)?previous:'all';collectionStaffBranchValue=branchFilter.value;}
  renderCollectionStaffGroups();
}
$('collectionStaffSearch')?.addEventListener('input',e=>{collectionStaffSearchTerm=e.target.value||'';renderCollectionStaffGroups();});
$('collectionStaffBranchFilter')?.addEventListener('change',e=>{collectionStaffBranchValue=e.target.value||'all';renderCollectionStaffGroups();});
$('collectionStaffStageFilter')?.addEventListener('change',e=>{collectionStaffStageValue=e.target.value||'all';renderCollectionStaffGroups();});
$('collectionStaffRefresh')?.addEventListener('click',()=>void loadCollectionStaffPortal());
$('collectionStaffCards')?.addEventListener('click',async e=>{
  const claim=e.target.closest('[data-collection-claim]');
  if(claim){claim.disabled=true;const {error}=await db.rpc('b2b_collection_claim_sample',{p_request_id:Number(claim.dataset.collectionClaim)});if(error){$('collectionStaffMessage').textContent=error.message||'This sample may already have been claimed. Refresh and try another.';claim.disabled=false;await loadCollectionStaffPortal();return;}$('collectionStaffMessage').textContent='Sample claimed successfully. You can now mark it collected.';await loadCollectionStaffPortal();return;}
  const btn=e.target.closest('[data-collection-mark]');if(!btn)return;btn.disabled=true;
  const {error}=await db.rpc('b2b_collection_mark_collected',{p_request_id:Number(btn.dataset.collectionMark),p_notes:null});
  if(error){$('collectionStaffMessage').textContent=error.message||'Could not mark sample collected.';btn.disabled=false;return;}
  $('collectionStaffMessage').textContent='Sample marked collected. Transit time has been recorded.';await loadCollectionStaffPortal();
});

// ---------------- B2C Patient Registration & Billing ----------------
const b2cCentres=[{id:1,name:'UNOMED Kannur'},{id:2,name:'UNOMED Payyanur'},{id:3,name:'UNOMED Cherupuzha'}];
let b2cTestsCache=[],b2cSelectedTests=[],b2cRowsCache=[],b2cLoaded=false,b2cPriceCache=new Map();
const b2cMoney=v=>'₹'+Number(v||0).toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2});
function b2cMsg(message,ok=false){const el=$('b2cMessage');if(el){el.textContent=message||'';el.classList.toggle('success',!!ok);}}
async function b2cLoadB2bAutomationSettings(){
 const panel=$('b2cB2bAutomationPanel'),host=$('b2cB2bAutomationRows');
 const role=String(profile?.role||'').trim().toLowerCase();
 const canManageAutomation=['admin','management'].includes(role);
 // Always set visibility explicitly. This also prevents a panel left open by a
 // previous admin session from remaining visible after a branch-staff login.
 if(panel)panel.classList.toggle('hidden',!canManageAutomation);
 if(!panel||!canManageAutomation)return;
 if(host)host.innerHTML='<tr><td colspan="3">Loading…</td></tr>';
 const [{data:settings,error:se},{data:branchRows,error:be}]=await Promise.all([
  db.from('b2c_b2b_automation_settings').select('branch_id,enabled'),
  db.from('branches').select('id,branch_name,network,active').eq('active',true).order('branch_name')
 ]);
 if(se||be){if(host)host.innerHTML=`<tr><td colspan="3">${esc((se||be).message)}</td></tr>`;return;}
 const enabled=new Map((settings||[]).map(x=>[Number(x.branch_id),!!x.enabled]));
 if(host)host.innerHTML=(branchRows||[]).map(b=>`<tr><td>${esc(b.network+' — '+b.branch_name)}</td><td><label class="b2c-automation-toggle"><input type="checkbox" data-b2c-b2b-branch="${Number(b.id)}" ${enabled.get(Number(b.id))?'checked':''}> <strong>${enabled.get(Number(b.id))?'Enabled':'Disabled'}</strong></label></td><td>${Number(b.id)===Number(branchRows.find(x=>x.branch_name.toLowerCase().includes('trikaripur'))?.id)?'Pilot branch':'Manual B2B unchanged when off'}</td></tr>`).join('')||'<tr><td colspan="3">No active branches found.</td></tr>';
}
async function b2cSetB2bAutomation(branchId,enabled){
 const role=String(profile?.role||'').trim().toLowerCase();
 if(!['admin','management'].includes(role)){await b2cLoadB2bAutomationSettings();return;}
 const msg=$('b2cB2bAutomationMessage');if(msg)msg.textContent='Saving setting…';
 const {error}=await db.from('b2c_b2b_automation_settings').upsert({branch_id:branchId,enabled,updated_by:user.id,updated_at:new Date().toISOString()},{onConflict:'branch_id'});
 if(error){if(msg)msg.textContent='Could not update setting: '+error.message;await b2cLoadB2bAutomationSettings();return;}
 if(msg)msg.textContent='Branch automation '+(enabled?'enabled':'disabled')+'.';await b2cLoadB2bAutomationSettings();
}

function b2cPrepareBranchOptions(){const el=$('b2cBranch');if(!el||!branches.length)return;const allowed=String(profile?.role||'').toLowerCase()==='branch_staff'?branches.filter(b=>Number(b.id)===Number(profile.branch_id)):branches;el.innerHTML=allowed.map(b=>`<option value="${Number(b.id)}">${esc(b.network)} — ${esc(b.branch_name)}</option>`).join('');if(profile?.role==='branch_staff')el.disabled=true;else el.disabled=false;}
function b2cRenderSelected(){const host=$('b2cSelectedTests');if(!host)return;host.innerHTML=b2cSelectedTests.length?b2cSelectedTests.map((t,i)=>{const missing=t.unit_price===null||t.unit_price===undefined||t.unit_price==='';const role=String(profile?.role||'').trim().toLowerCase();const canEdit=['admin','management'].includes(role)||(role==='branch_staff'&&missing&&Number($('b2cBranch')?.value)===Number(profile?.branch_id));const route=t.external_provider==='thyrocare'?'thyrocare':t.routing_type;return `<div class="b2c-test-row" data-b2c-row="${i}"><div class="b2c-test-name"><strong>${esc(t.test_name)}</strong><small>Test ${i+1} · ${missing?'Price not configured':b2cMoney(t.unit_price)}</small></div><label>Test price (₹)<input type="number" min="0" step="0.01" data-b2c-price="${i}" value="${missing?'':Number(t.unit_price).toFixed(2)}" placeholder="${missing?'Enter branch price':'Price'}" ${canEdit?'':'readonly'} required></label><label>Route<select data-b2c-route="${i}"><option value="in_house" ${route==='in_house'?'selected':''}>In-house — originating branch</option><option value="outsource" ${route==='outsource'?'selected':''}>Internal processing centre</option><option value="thyrocare" ${route==='thyrocare'?'selected':''}>External — Thyrocare</option></select></label><label class="b2c-centre-wrap ${route==='outsource'?'':'hidden'}">Processing centre<select data-b2c-centre="${i}">${b2cCentres.map(c=>`<option value="${c.id}" ${Number(t.processing_centre_id)===c.id?'selected':''}>${c.name}</option>`).join('')}</select></label><label class="b2c-thyro-tat-wrap ${route==='thyrocare'?'':'hidden'}">Expected Thyrocare TAT (hours)<input type="number" min="1" max="720" step="1" data-b2c-thyro-tat="${i}" value="${Number(t.external_expected_tat_hours||48)}" required></label><button type="button" class="secondary b2c-remove" data-b2c-remove="${i}" aria-label="Remove ${esc(t.test_name)}">Remove</button></div>`;}).join(''):'<p class="b2c-empty">No tests selected. Add tests from the shared catalogue.</p>';b2cRecalculateGross();}
async function b2cLoadPrice(branchId,testId){const key=`${branchId}:${testId}`;if(b2cPriceCache.has(key))return b2cPriceCache.get(key);const {data,error}=await db.from('b2c_test_prices').select('id,branch_id,test_id,price,is_active').eq('branch_id',branchId).eq('test_id',testId).eq('is_active',true).maybeSingle();if(error){b2cMsg('Price lookup failed: '+error.message);return null;}const price=data?Number(data.price):null;b2cPriceCache.set(key,price);return price;}
async function b2cSavePrice(branchId,testId,price){const role=String(profile?.role||'').trim().toLowerCase();if(role==='branch_staff'){if(Number(branchId)!==Number(profile?.branch_id))throw new Error('Branch staff can configure prices only for their own branch.');const {data:existing,error:lookupError}=await db.from('b2c_test_prices').select('id,price,is_active').eq('branch_id',branchId).eq('test_id',testId).maybeSingle();if(lookupError)throw lookupError;if(existing&&existing.is_active)throw new Error('This branch price is already configured. Only Admin or Management can edit an existing price.');const {error}=await db.from('b2c_test_prices').upsert({branch_id:branchId,test_id:testId,price,is_active:true,created_by:user.id,updated_by:user.id},{onConflict:'branch_id,test_id'});if(error)throw error;}else if(['admin','management'].includes(role)){const {error}=await db.from('b2c_test_prices').upsert({branch_id:branchId,test_id:testId,price,is_active:true,updated_by:user.id},{onConflict:'branch_id,test_id'});if(error)throw error;}else{throw new Error('You do not have permission to configure test prices.');}b2cPriceCache.set(`${branchId}:${testId}`,price);}
function b2cRecalculateGross(){const total=b2cSelectedTests.reduce((a,t)=>a+(Number(t.unit_price)||0),0);const gross=$('b2cGross');if(gross){gross.value=total.toFixed(2);}b2cUpdateNet();}
async function b2cAddSelectedTest(test){const branchId=Number($('b2cBranch')?.value);let price=await b2cLoadPrice(branchId,Number(test.id));b2cSelectedTests.push({test_id:Number(test.id),test_name:test.test_name,routing_type:'in_house',external_provider:null,external_expected_tat_hours:48,processing_centre_id:null,unit_price:price});b2cRenderSelected();}

function b2cUpdateNet(){const gross=Number($('b2cGross')?.value||0),discount=Number($('b2cDiscount')?.value||0),net=Math.max(0,gross-discount);if($('b2cNetAmount'))$('b2cNetAmount').textContent=b2cMoney(net);if($('b2cDiscount'))$('b2cDiscount').setCustomValidity(discount>gross?'Discount cannot exceed gross amount.':'');}
async function b2cLoadPriceMaster(){
 const host=$('b2cPriceMasterRows');if(!host)return;
 const role=String(profile?.role||'').toLowerCase();
 const canEdit=['admin','management'].includes(role);
 const branchId=Number($('b2cBranch')?.value||profile?.branch_id);
 let q=db.from('b2c_test_prices').select('id,branch_id,test_id,price,is_active,updated_at');
 if(role==='branch_staff')q=q.eq('branch_id',branchId);
 const {data,error}=await q.order('updated_at',{ascending:false});
 if(error){host.innerHTML=`<tr><td colspan="5">${esc(error.message)}</td></tr>`;return;}
 host.innerHTML=(data||[]).map(r=>{
  const t=b2cTestsCache.find(x=>Number(x.id)===Number(r.test_id)),b=branches.find(x=>Number(x.id)===Number(r.branch_id));
  return `<tr data-b2c-price-row="${Number(r.id)}">
   <td>${esc(b?.branch_name||('Branch '+r.branch_id))}</td>
   <td>${esc(t?.test_name||('Test '+r.test_id))}</td>
   <td data-price-cell>${b2cMoney(r.price)}</td>
   <td>${r.is_active?'Active':'Inactive'}</td>
   <td>${canEdit?`<button type="button" class="secondary" data-b2c-edit-price="${Number(r.id)}">Edit</button>`:'—'}</td>
  </tr>`;
 }).join('')||'<tr><td colspan="5">No prices configured yet.</td></tr>';
}
async function loadB2CModule(){if(!db||!profile)return;b2cPrepareBranchOptions();await b2cLoadB2bAutomationSettings();const picker=$('b2cTestPicker');if(!b2cTestsCache.length){if(picker)picker.innerHTML='<option value="">Loading shared test catalogue…</option>';const {data,error}=await db.from('b2b_tests').select('id,test_name,active').eq('active',true).order('test_name');if(error){b2cMsg('Unable to load shared test catalogue: '+error.message);return;}b2cTestsCache=data||[];if(picker)picker.innerHTML='<option value="">Select a test</option>'+b2cTestsCache.map(t=>`<option value="${t.id}">${esc(t.test_name)}</option>`).join('');}await b2cLoadPriceMaster();const today=b2bLocalDate();if($('b2cDate')&&!$('b2cDate').value)$('b2cDate').value=today;await b2cLoadRegistrations();b2cLoaded=true;}
async function b2cLoadRegistrations(){const body=$('b2cRows');if(body)body.innerHTML='<tr><td colspan="9">Loading registrations…</td></tr>';let registrationQuery=db.from('b2c_registrations').select('id,registration_no,originating_branch_id,patient_name,patient_ref,patient_age,patient_sex,ayus_barcode_value,ayus_reference,sample_type,request_date,gross_amount,discount_amount,net_amount,payment_status,payment_mode,payment_reference,invoice_reference,remarks,registration_status,sample_accepted_at').order('created_at',{ascending:false}).limit(250);if(String(profile?.role||'').toLowerCase()==='branch_staff')registrationQuery=registrationQuery.eq('originating_branch_id',Number(profile.branch_id));const {data,error}=await registrationQuery;if(error){if(body)body.innerHTML=`<tr><td colspan="9">${esc(error.message)}</td></tr>`;return;}b2cRowsCache=data||[];const ids=b2cRowsCache.map(r=>r.id);let tests=[];if(ids.length){const result=await db.from('b2c_registration_tests').select('registration_id,test_name_snapshot,routing_type,external_provider,test_status').in('registration_id',ids);if(result.error){if(body)body.innerHTML=`<tr><td colspan="9">${esc(result.error.message)}</td></tr>`;return;}tests=result.data||[];}b2cRowsCache.forEach(r=>r._tests=tests.filter(t=>Number(t.registration_id)===Number(r.id)));b2cRenderRows();const inhouse=tests.filter(t=>t.routing_type==='in_house'&&!t.external_provider).length,outsource=tests.filter(t=>t.routing_type==='outsource'||t.external_provider).length,pending=b2cRowsCache.filter(r=>!r.sample_accepted_at).length;const k=$('b2cKpis');if(k)k.innerHTML=[[b2cRowsCache.length,'Registrations loaded'],[pending,'Awaiting sample acceptance'],[inhouse,'In-house tests'],[outsource,'Outsourced tests']].map(([n,l])=>`<article><small>${l}</small><strong>${n}</strong></article>`).join('');}
function b2cRenderRows(){
 const body=$('b2cRows');if(!body)return;
 const q=($('b2cSearch')?.value||'').toLowerCase(),status=$('b2cStatusFilter')?.value||'all';
 const role=String(profile?.role||'').toLowerCase(),canManage=['admin','management'].includes(role);
 const rows=b2cRowsCache.filter(r=>(status==='all'||r.registration_status===status)&&[r.registration_no,r.patient_name,r.ayus_barcode_value].filter(Boolean).join(' ').toLowerCase().includes(q));
 body.innerHTML=rows.length?rows.map(r=>{
  const branch=branches.find(b=>Number(b.id)===Number(r.originating_branch_id));
  const names=(r._tests||[]).map(t=>t.test_name_snapshot).join(', ');
  const canAccept=Number(r.originating_branch_id)===Number(profile?.branch_id)&&!r.sample_accepted_at&&r.registration_status!=='cancelled';
  const actions=[canAccept?`<button type="button" class="secondary" data-b2c-accept="${r.id}">Accept sample</button>`:''];
  if(canManage){actions.push(`<button type="button" class="secondary" data-b2c-edit-registration="${r.id}">Edit</button>`);
   if(r.registration_status!=='cancelled')actions.push(`<button type="button" class="secondary" data-b2c-delete-registration="${r.id}">Delete</button>`);}
  return `<tr><td><strong>${esc(r.registration_no||('B2C-'+r.id))}</strong></td><td>${esc(r.request_date||'')}</td><td>${esc(branch?.branch_name||('Branch '+r.originating_branch_id))}</td><td>${esc(r.patient_name)}</td><td>${esc(r.ayus_barcode_value||'—')}</td><td title="${esc(names)}">${esc(names||'—')}</td><td>${b2cMoney(r.net_amount)}</td><td><span class="b2c-status">${esc(String(r.registration_status||'registered').replaceAll('_',' '))}</span></td><td>${actions.filter(Boolean).join(' ')||'—'}</td></tr>`;
 }).join(''):'<tr><td colspan="9">No matching B2C registrations.</td></tr>';
}
// ---------------- B2C barcode image OCR + barcode decoding ----------------
let b2cBarcodeFile=null;
let b2cBarcodeFiles=[];
let b2cBarcodePreviewUrl=null;
let b2cBarcodeStoragePath=null;
let b2cBarcodeStoragePaths=[];
function b2cOcrStatus(message,isError=false){const el=$('b2cOcrStatus');if(el){el.textContent=message;el.classList.toggle('error',!!isError);}}
function b2cSetIfEmpty(id,value){const el=$(id);if(el&&value&&!el.value)el.value=value;}
function b2cParseAyusOcr(raw){
  const lines=String(raw||'').replace(/\r/g,'\n').split('\n').map(x=>x.replace(/[|]/g,'I').replace(/\s+/g,' ').trim()).filter(Boolean);
  const joined=lines.join('\n');
  const clean=v=>String(v||'').replace(/^[/\s:;,-]+|[/\s:;,-]+$/g,'').replace(/\s{2,}/g,' ').trim();
  let ref='';
  for(const line of lines){const m=line.match(/\b\d{2,6}\s*[-/]\s*[A-Z0-9]{3,}\b/i);if(m){ref=m[0].replace(/\s+/g,'').replace('/','-');break;}}
  let name='';
  // Ayus labels commonly print the accession and patient name together in the top header.
  for(const line of lines){
    if(ref && line.toLowerCase().includes(ref.toLowerCase())){
      let after=line.replace(new RegExp(ref.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'i'),'').replace(/^\s*[/|:;,-]+\s*/,'');
      after=after.replace(/\b(?:serum|plasma|urine|edta|whole blood|plasma)\b.*$/i,'');
      after=clean(after);
      if(after && /[A-Za-z]{2,}/.test(after)) {name=after;break;}
    }
  }
  // Fallback: header may be split over a separate OCR line or the reference may be unreadable.
  if(!name){
    for(const line of lines){
      const m=line.match(/\b((?:Mr|Mrs|Ms|Miss|Master|Baby|Dr)\.?\s+[A-Z][A-Z .'-]{1,60})\b/i);
      if(m){name=clean(m[1]);break;}
    }
  }
  // Some Ayus print/OCR passes split the accession and patient name into adjacent lines.
  if(!name){
    for(let i=0;i<lines.length;i++){
      if(/\b\d{2,6}\s*[-/]\s*[A-Z0-9]{3,}\b/i.test(lines[i]) && lines[i+1]){
        const m=lines[i+1].match(/\b((?:Mr|Mrs|Ms|Miss|Master|Baby|Dr)\.?\s+[A-Z][A-Z .'-]{1,60})\b/i);
        if(m){name=clean(m[1]);break;}
      }
    }
  }
  if(!name){
    const m=joined.match(/(?:patient\s*name|name)\s*[:#-]?\s*([^\n]+)/i);
    if(m)name=clean(m[1]);
  }
  name=name.replace(/\b(?:age|serum|plasma|urine|edta|whole blood)\b.*$/i,'').trim();
  let age='',sex='';
  const ageSex=joined.match(/\b(\d{1,3})\s*(?:yrs?|years?)?\s*[/, -]*\s*(M|F|Male|Female)\b/i)||joined.match(/\b(M|F|Male|Female)\s*[/, -]*\s*(\d{1,3})\s*(?:yrs?|years?)?\b/i);
  if(ageSex){if(/^\d/.test(ageSex[1])){age=ageSex[1];sex=ageSex[2];}else{sex=ageSex[1];age=ageSex[2];}}
  if(!age){const m=joined.match(/\bAge\s*[:=-]?\s*(\d{1,3})\b/i);if(m)age=m[1];}
  if(!sex){const m=joined.match(/\b(?:Sex|Gender)\s*[:=-]?\s*(Male|Female|M|F)\b/i);if(m)sex=m[1];}
  let sample='';
  const sampleMatch=joined.match(/\b(serum|plasma|edta|urine|whole\s*blood|fluoride|citrate|stool|swab|csf)\b/i);
  if(sampleMatch)sample=sampleMatch[1].replace(/\b\w/g,c=>c.toUpperCase());
  const tests=[];
  const aliases=[
    [/\bfasting\s*(?:blood\s*)?sugar\b|\bfbs\b|\bglucose\s*fasting\b|\bblood\s*sugar\s*\(?\s*fbs\s*\)?/i,'Fasting Blood Sugar (FBS)'],
    [/\bpost\s*prandial\s*(?:blood\s*)?sugar\b|\bppbs\b/i,'PPBS'],
    [/\brandom\s*(?:blood\s*)?sugar\b|\brbs\b/i,'RBS'],
    [/\bc\s*reactive\s*protein\b|\bcrp\b/i,'C Reactive Protein (CRP)'],
    [/\bvitamin\s*d3?\b/i,'Vitamin D3'],[/\bserum\s*calcium\b|\bcalcium\b/i,'Serum Calcium'],
    [/\bcomplete\s*blood\s*count\b|\bcbc\b|\bha?emogram\b/i,'CBC'],
    [/\blipid\s*profile\b/i,'Lipid Profile'],[/\bhba1c\b/i,'HbA1c'],[/\bthyroid\s*profile\b|\btft\b/i,'TFT'],
    [/\bthyroid\s*stimulating\s*hormone\b|\btsh\b/i,'TSH'],[/\bcreatinine\b/i,'Creatinine'],[/\buric\s*acid\b/i,'Uric Acid'],
    [/\burea\b/i,'Urea'],[/\bsgot\b|\bast\b/i,'SGOT'],[/\bsgpt\b|\balt\b/i,'SGPT'],[/\bprothrombin\b|\bpt\s*\/\s*inr\b/i,'PT/INR'],
    [/\blpt\b/i,'LPT']
  ];
  for(const line of lines){
    let candidate=clean(line.replace(/^\s*[•*–—-]+\s*/,'')); 
    // Remove accession/name header and sample demographics before test matching.
    if(ref && candidate.toLowerCase().includes(ref.toLowerCase())) candidate=clean(candidate.replace(new RegExp(ref.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'i'),'').replace(/^\s*[/|:;,-]+\s*/,'')); 
    candidate=candidate.replace(/\b(?:serum|plasma|urine|edta|whole blood)\s*\/?.*$/i,'').trim();
    if(!candidate || /^\d{1,3}\s*(?:yrs?|years?)?\s*[/, -]*\s*(?:m|f|male|female)\b/i.test(candidate)) continue;
    for(const [re,label] of aliases){if(re.test(candidate)){tests.push(label);break;}}
  }
  return {name,age,sex,sample,ref,tests:[...new Set(tests)]};
}
function b2cImageVariants(file){
  return new Promise(async(resolve,reject)=>{
    try{
      const url=URL.createObjectURL(file),img=new Image();img.onload=()=>{
        URL.revokeObjectURL(url);
        const variants=[];
        const make=(sx,sy,sw,sh,scale,mode)=>{
          const c=document.createElement('canvas');c.width=Math.max(1,Math.round(sw*scale));c.height=Math.max(1,Math.round(sh*scale));
          const ctx=c.getContext('2d',{willReadFrequently:true});ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
          ctx.drawImage(img,sx,sy,sw,sh,0,0,c.width,c.height);
          if(mode){const d=ctx.getImageData(0,0,c.width,c.height),a=d.data;for(let i=0;i<a.length;i+=4){const y=(a[i]*.299+a[i+1]*.587+a[i+2]*.114);let v=mode==='threshold'?(y>170?255:0):Math.max(0,Math.min(255,(y-125)*1.65+128));a[i]=a[i+1]=a[i+2]=v;}ctx.putImageData(d,0,0);}
          variants.push(c);
        };
        const w=img.naturalWidth,h=img.naturalHeight;
        make(0,0,w,h,Math.min(3,2200/w),'contrast');
        make(0,0,w,h,Math.min(3,2200/w),'threshold');
        // The upper label commonly carries the accession and patient name; the lower area carries sample and test names.
        make(0,0,w,Math.round(h*.58),Math.min(4,1800/w),'contrast');
        make(0,Math.round(h*.35),w,h-Math.round(h*.35),Math.min(4,1800/w),'contrast');
        // Standardized high-resolution header crops: accession + patient name are
        // printed in a narrow top strip and can disappear in full-image scaling.
        make(0,0,w,Math.round(h*.24),Math.max(1,Math.min(6,2600/w)),'contrast');
        make(0,0,w,Math.round(h*.32),Math.max(1,Math.min(6,2600/w)),'threshold');
        resolve(variants);
      };img.onerror=()=>{URL.revokeObjectURL(url);reject(new Error('Could not open this image.'));};img.src=url;
    }catch(e){reject(e);}
  });
}
async function b2cDecodeBarcodeFromVariants(variants){
  if(!window.ZXing?.BrowserMultiFormatReader)return '';
  const reader=new ZXing.BrowserMultiFormatReader();
  try{for(const canvas of variants){try{const image=new Image();image.src=canvas.toDataURL('image/png');await image.decode();const result=await reader.decodeFromImageElement(image);const value=result?.getText?.();if(value)return value;}catch(_){}}}finally{reader.reset?.();}
  return '';
}
async function b2cEnsureTestCatalogue(){
  if(b2cTestsCache.length)return b2cTestsCache;
  const picker=$('b2cTestPicker');if(picker)picker.innerHTML='<option value="">Loading shared test catalogue…</option>';
  const {data,error}=await db.from('b2b_tests').select('id,test_name,active').eq('active',true).order('test_name');
  if(error)throw new Error('Could not load shared test catalogue: '+error.message);
  b2cTestsCache=data||[];
  if(picker)picker.innerHTML='<option value="">Select a test</option>'+b2cTestsCache.map(t=>`<option value="${t.id}">${esc(t.test_name)}</option>`).join('');
  return b2cTestsCache;
}
function b2cMatchCatalogueTest(detected){
  const raw=String(detected||'').trim().toLowerCase();
  // Confirmed shared catalogue mapping: FBS, PPBS and RBS use test ID 102.
  // Normalize OCR text so bracketed abbreviations and punctuation are accepted.
  const compact=raw.replace(/\([^)]*\)/g,' ').replace(/[^a-z0-9]+/g,' ').trim().replace(/\s+/g,' ');
  const isBloodGlucose=/\b(fbs|ppbs|rbs)\b/i.test(raw) ||
    /^(fasting blood sugar|fasting sugar|glucose fasting|post ?prandial blood sugar|postprandial blood sugar|random blood sugar)$/.test(compact);
  if(isBloodGlucose){
    const glucoseTest=b2cTestsCache.find(t=>Number(t.id)===102 && t.active!==false);
    if(glucoseTest)return glucoseTest;
  }
  const aliases={
    'fbs':'blood glucose (fbs/ppbs/rbs)','fasting blood sugar':'blood glucose (fbs/ppbs/rbs)',
    'fasting blood sugar (fbs)':'blood glucose (fbs/ppbs/rbs)','fasting sugar':'blood glucose (fbs/ppbs/rbs)',
    'glucose fasting':'blood glucose (fbs/ppbs/rbs)','ppbs':'blood glucose (fbs/ppbs/rbs)',
    'post prandial blood sugar':'blood glucose (fbs/ppbs/rbs)','postprandial blood sugar':'blood glucose (fbs/ppbs/rbs)',
    'rbs':'blood glucose (fbs/ppbs/rbs)','random blood sugar':'blood glucose (fbs/ppbs/rbs)',
    'crp':'c reactive protein (crp)','cbc':'complete blood count','hba1c':'hba1c',
    'lpt':'lipid profile','lipid profile test':'lipid profile'
  };
  const target=aliases[raw]||aliases[compact]||raw;
  const norm=v=>String(v||'').toLowerCase().replace(/[^a-z0-9]/g,'');
  const targetNorm=norm(target);
  let matches=b2cTestsCache.filter(t=>norm(t.test_name)===targetNorm);
  if(!matches.length && targetNorm==='bloodglucosefbsppbsrbs'){
    matches=b2cTestsCache.filter(t=>Number(t.id)===102 && t.active!==false);
  }
  if(!matches.length){
    const aliasTokens=Object.entries(aliases).filter(([a,v])=>v===target).map(([a])=>norm(a));
    matches=b2cTestsCache.filter(t=>{const n=norm(t.test_name);return n===targetNorm||aliasTokens.some(a=>a&&n.includes(a));});
  }
  if(!matches.length && /^(fbs|fasting blood sugar|fasting blood sugar fbs|fasting sugar|glucose fasting)$/i.test(compact)){
    matches=b2cTestsCache.filter(t=>Number(t.id)===102 && t.active!==false);
  }
  if(!matches.length && /^(lpt|lipid profile test|lipid profile)$/i.test(raw)){
    matches=b2cTestsCache.filter(t=>/lipid/i.test(t.test_name));
  }
  return matches.length===1?matches[0]:null;
}
let b2cLabelResults=[];
function b2cRenderLabelResults(){
  const host=$('b2cBarcodeResults');if(!host)return;
  const seen=new Set(),duplicates=new Set();
  for(const r of b2cLabelResults){if(r.barcode){if(seen.has(r.barcode))duplicates.add(r.barcode);seen.add(r.barcode);}}
  const decoded=b2cLabelResults.filter(r=>r.barcode).length;
  host.innerHTML=`<div class=\"b2c-label-summary\"><strong>Barcode processing summary</strong><span>${b2cLabelResults.length} image(s) · ${decoded} decoded · ${b2cLabelResults.length-decoded} need manual check</span></div>`+
    b2cLabelResults.map((r,i)=>{const duplicate=r.barcode&&duplicates.has(r.barcode);const status=!r.barcode?'Not decoded':duplicate?'Duplicate barcode':'Decoded';const cls=!r.barcode||duplicate?'warning':'success';return `<article class=\"b2c-label-result\"><div class=\"b2c-label-result-head\"><strong>Label ${i+1}: ${esc(r.fileName)}</strong><span class=\"b2c-label-pill ${cls}\">${status}</span></div><dl><dt>Decoded barcode</dt><dd>${esc(r.barcode||'—')}</dd><dt>Printed Ayus reference (OCR)</dt><dd>${esc(r.printedRef||'—')}</dd><dt>Patient / age / sex</dt><dd>${esc([r.name,r.age?`${r.age} yrs`:'',r.sex].filter(Boolean).join(' · ')||'Not detected')}</dd><dt>Sample</dt><dd>${esc(r.sample||'Not detected')}</dd><dt>Tests detected</dt><dd>${esc((r.tests||[]).join(', ')||'No test detected')}</dd></dl>${duplicate?'<p class=\"b2c-label-warning\">This decoded barcode also appears on another uploaded image. Verify before saving.</p>':''}</article>`;}).join('');
  host.classList.remove('hidden');
}
async function b2cRunImageOcr(){
  const files=[...(b2cBarcodeFiles||[])];if(!files.length){b2cOcrStatus('Choose one or more barcode label images first.',true);return;}
  if(files.length>10){b2cOcrStatus('Upload a maximum of 10 barcode labels per registration.',true);return;}
  for(const file of files){if(!/^image\/(jpeg|png|webp)$/.test(file.type)){b2cOcrStatus('Only JPG, PNG and WEBP images are supported.',true);return;}if(file.size>8*1024*1024){b2cOcrStatus(`${file.name} is larger than 8 MB. Resize it and try again.`,true);return;}}
  b2cBarcodeFiles=files;b2cBarcodeFile=files[0];b2cBarcodeStoragePaths=[];
  if(b2cBarcodePreviewUrl)URL.revokeObjectURL(b2cBarcodePreviewUrl);
  b2cBarcodePreviewUrl=URL.createObjectURL(files[0]);const preview=$('b2cBarcodePreview');preview.src=b2cBarcodePreviewUrl;preview.classList.remove('hidden');
  const button=$('b2cRunOcr');button.disabled=true;
  try{
    if(!window.Tesseract?.recognize)throw new Error('OCR library did not load. Refresh the page and check your internet connection.');
    await b2cEnsureTestCatalogue();
    const allParsed=[],rawParts=[],barcodes=[];b2cLabelResults=[];
    for(let fi=0;fi<files.length;fi++){
      const file=files[fi];b2cOcrStatus(`Processing label ${fi+1} of ${files.length}: enhancing image…`);
      const variants=await b2cImageVariants(file);b2cOcrStatus(`Label ${fi+1}/${files.length}: decoding barcode…`);
      const barcode=await b2cDecodeBarcodeFromVariants(variants);if(barcode&&!barcodes.includes(barcode))barcodes.push(barcode);
      let best={text:'',confidence:-1};const passTexts=[];
      for(let i=0;i<variants.length;i++){
        b2cOcrStatus(`Reading label ${fi+1}/${files.length} · OCR pass ${i+1}/${variants.length}…`);
        const result=await Tesseract.recognize(variants[i],'eng',{logger:m=>{if(m.status==='recognizing text')b2cOcrStatus(`Label ${fi+1}/${files.length} · pass ${i+1}/${variants.length} · ${Math.round((m.progress||0)*100)}%`);}});
        const text=result?.data?.text||'';
        if(text.trim())passTexts.push(text);
        const confidence=Number(result?.data?.confidence||0)+(text.match(/[A-Za-z]{3,}/g)||[]).length;
        if(confidence>best.confidence)best={text,confidence};
      }
      // A single OCR pass may miss the small header. Parse the union of all passes
      // so a readable name/reference from the enlarged header crop is not discarded
      // just because another pass scored higher on the larger body text.
      const combinedOcrText=[...new Set(passTexts.map(t=>t.trim()).filter(Boolean))].join('\n');
      const displayOcrText=combinedOcrText||best.text;
      rawParts.push(`--- ${file.name} ---\n${displayOcrText}`);
      const labelParsed=b2cParseAyusOcr(displayOcrText);
      allParsed.push(labelParsed);
      b2cLabelResults.push({fileName:file.name,barcode:barcode||'',printedRef:labelParsed.ref||'',name:labelParsed.name||'',age:labelParsed.age||'',sex:labelParsed.sex||'',sample:labelParsed.sample||'',tests:labelParsed.tests||[],rawText:displayOcrText});
    }
    // Use the first available patient identity fields; combine tests and references across all uploaded labels.
    b2cRenderLabelResults();
    const parsed={name:'',age:'',sex:'',sample:'',ref:'',tests:[]};
    for(const x of allParsed){for(const k of ['name','age','sex','sample','ref'])if(!parsed[k]&&x[k])parsed[k]=x[k];parsed.tests.push(...(x.tests||[]));}
    parsed.tests=[...new Set(parsed.tests)];
    const identityKeys=['name','ref'];
    const identityConflicts=identityKeys.filter(k=>new Set(allParsed.map(x=>String(x[k]||'').trim().toLowerCase()).filter(Boolean)).size>1);
    if(parsed.name)$('b2cPatientName').value=parsed.name;if(parsed.ref)$('b2cAyusRef').value=parsed.ref;if(parsed.age)$('b2cAge').value=parsed.age;
    if(parsed.sex){const sx=/^(m|male)$/i.test(parsed.sex)?'Male':/^(f|female)$/i.test(parsed.sex)?'Female':'';if(sx)$('b2cSex').value=sx;}
    if(parsed.sample)$('b2cSampleType').value=parsed.sample;
    if(barcodes.length)$('b2cBarcode').value=barcodes.join(', ');else if(parsed.ref)$('b2cBarcode').value=parsed.ref.replace(/[^A-Za-z0-9]/g,'');
    const suggested=[],unmatched=[],ambiguous=[];
    for(const detected of parsed.tests){
      const match=b2cMatchCatalogueTest(detected);
      if(match){if(!b2cSelectedTests.some(t=>Number(t.test_id)===Number(match.id))){await b2cAddSelectedTest(match);suggested.push(match.test_name);}}
      else {const raw=String(detected).toLowerCase();const target=/\b(fbs|ppbs|rbs)\b/i.test(raw)||/^(fasting blood sugar|fasting sugar|glucose fasting|post ?prandial blood sugar|random blood sugar)$/i.test(raw.replace(/\([^)]*\)/g,' ').replace(/[^a-z0-9]+/gi,' ').trim())?'Blood Glucose (FBS/PPBS/RBS)':detected;const n=target.toLowerCase().replace(/[^a-z0-9]/g,'');const candidates=b2cTestsCache.filter(t=>{const x=String(t.test_name).toLowerCase().replace(/[^a-z0-9]/g,'');return x===n||x.includes(n)||n.includes(x);});if(candidates.length>1)ambiguous.push(`${detected}: ${candidates.map(t=>t.test_name).join(' / ')}`);else unmatched.push(detected);}
    }
    b2cRenderSelected();
    $('b2cOcrText').textContent=rawParts.join('\n\n');$('b2cOcrText').classList.remove('hidden');
    const found=[];if(parsed.ref)found.push('Ayus reference detected');if(parsed.name)found.push('patient name detected');if(parsed.age)found.push('age detected');if(parsed.sex)found.push('sex detected');if(parsed.sample)found.push('sample detected');if(suggested.length)found.push('tests auto-selected: '+suggested.join(', '));if(ambiguous.length)found.push('manual review required: '+ambiguous.join('; '));if(unmatched.length)found.push('unmatched tests: '+unmatched.join(', '));if(identityConflicts.length)found.push('WARNING: labels contain different patient identity details ('+identityConflicts.join(', ')+'); verify before saving');found.push(barcodes.length?`${barcodes.length} barcode(s) decoded`:'barcode not decoded — verify printed reference manually');
    b2cOcrStatus(`Processed ${files.length} label(s): `+(found.join(' · ')||'No reliable fields detected')+'. Verify every field and test before saving.');
  }catch(err){b2cOcrStatus(err?.message||'Could not read this image. Try a clearer, well-lit image.',true);}finally{button.disabled=false;}
}
$('b2cBarcodeImage')?.addEventListener('change',()=>{
  const newlySelected=Array.from($('b2cBarcodeImage').files||[]);if(!newlySelected.length)return;
  const key=f=>`${f.name}|${f.size}|${f.lastModified}`;
  const merged=[...(b2cBarcodeFiles||[])];
  for(const f of newlySelected)if(!merged.some(x=>key(x)===key(f)))merged.push(f);
  if(merged.length>10){b2cOcrStatus('A maximum of 10 barcode label images can be added. Remove/reset and try again.',true);return;}
  b2cBarcodeFiles=merged;b2cBarcodeFile=merged[0];
  // Keep the native file input synchronized so the same accumulated set is
  // available to the existing form and upload flow after separate selections.
  try{const dt=new DataTransfer();for(const f of merged)dt.items.add(f);$('b2cBarcodeImage').files=dt.files;}catch(_){}
  if(b2cBarcodePreviewUrl)URL.revokeObjectURL(b2cBarcodePreviewUrl);
  b2cBarcodePreviewUrl=URL.createObjectURL(merged[0]);const img=$('b2cBarcodePreview');img.src=b2cBarcodePreviewUrl;img.classList.remove('hidden');
  b2cOcrStatus(`${merged.length} label image(s) queued (${newlySelected.length} newly added). Click “Read barcode & patient details” to process all labels.`);
});
$('b2cRunOcr')?.addEventListener('click',()=>void b2cRunImageOcr());
$('b2cB2bAutomationRefresh')?.addEventListener('click',()=>void b2cLoadB2bAutomationSettings());
$('b2cB2bAutomationRows')?.addEventListener('change',e=>{const toggle=e.target.closest('[data-b2c-b2b-branch]');if(toggle)void b2cSetB2bAutomation(Number(toggle.dataset.b2cB2bBranch),toggle.checked);});

$('b2cAddTest')?.addEventListener('click',()=>{const id=Number($('b2cTestPicker')?.value);const test=b2cTestsCache.find(t=>Number(t.id)===id);if(!test)return;if(b2cSelectedTests.some(t=>Number(t.test_id)===id)){b2cMsg('This test is already selected.');return;}void b2cAddSelectedTest(test);$('b2cTestPicker').value='';b2cMsg('');});
$('b2cSelectedTests')?.addEventListener('change',async e=>{const priceInput=e.target.closest('[data-b2c-price]');if(priceInput){const i=Number(priceInput.dataset.b2cPrice),t=b2cSelectedTests[i],price=Number(priceInput.value),branchId=Number($('b2cBranch').value);if(!Number.isFinite(price)||price<0){b2cMsg('Enter a valid non-negative test price.');return;}try{await b2cSavePrice(branchId,t.test_id,price);t.unit_price=price;b2cMsg('Branch test price saved and will be reused next time.',true);b2cRenderSelected();}catch(err){b2cMsg('Could not save test price: '+err.message);}return;}const route=e.target.closest('[data-b2c-route]'),centre=e.target.closest('[data-b2c-centre]');if(route){const i=Number(route.dataset.b2cRoute),t=b2cSelectedTests[i];t.external_provider=route.value==='thyrocare'?'thyrocare':null;t.routing_type=route.value==='outsource'?'outsource':'in_house';if(route.value!=='outsource')t.processing_centre_id=null;else t.processing_centre_id=t.processing_centre_id||b2cCentres[0].id;b2cRenderSelected();}const thyroTat=e.target.closest('[data-b2c-thyro-tat]');if(thyroTat){const i=Number(thyroTat.dataset.b2cThyroTat);b2cSelectedTests[i].external_expected_tat_hours=Math.max(1,Math.min(720,Number(thyroTat.value)||48));}if(centre){const i=Number(centre.dataset.b2cCentre);b2cSelectedTests[i].processing_centre_id=Number(centre.value);}});
$('b2cSelectedTests')?.addEventListener('click',e=>{const b=e.target.closest('[data-b2c-remove]');if(!b)return;b2cSelectedTests.splice(Number(b.dataset.b2cRemove),1);b2cRenderSelected();});
$('b2cGross')?.addEventListener('input',b2cUpdateNet);$('b2cDiscount')?.addEventListener('input',b2cUpdateNet);
$('b2cRegistrationForm')?.addEventListener('reset',()=>{b2cSelectedTests=[];b2cBarcodeFile=null;b2cBarcodeFiles=[];b2cBarcodeStoragePath=null;b2cBarcodeStoragePaths=[];if($('b2cBarcodeImage'))$('b2cBarcodeImage').value='';if($('b2cBarcodePreview'))$('b2cBarcodePreview').classList.add('hidden');if($('b2cOcrText'))$('b2cOcrText').classList.add('hidden');b2cOcrStatus('No barcode image selected.');setTimeout(()=>{b2cRenderSelected();b2cUpdateNet();if($('b2cDate'))$('b2cDate').value=b2bLocalDate();},0);});
$('b2cRegistrationForm')?.addEventListener('submit',async e=>{e.preventDefault();if(!b2cSelectedTests.length){b2cMsg('Select at least one test before saving.');return;}const branchId=Number($('b2cBranch').value),gross=Number($('b2cGross').value||0),discount=Number($('b2cDiscount').value||0);if(discount>gross){b2cMsg('Discount cannot exceed gross amount.');return;}for(const t of b2cSelectedTests){if(t.unit_price===null||t.unit_price===undefined||t.unit_price===''){b2cMsg('Enter and save a price for '+t.test_name+' before saving.');return;}if(t.external_provider==='thyrocare'&&(!Number.isInteger(Number(t.external_expected_tat_hours))||Number(t.external_expected_tat_hours)<1||Number(t.external_expected_tat_hours)>720)){b2cMsg('Set a valid expected Thyrocare TAT (1–720 hours) for '+t.test_name+'.');return;}if(t.routing_type==='outsource'&&!t.processing_centre_id){b2cMsg('Select a processing centre for every outsourced test.');return;}if(t.routing_type==='outsource'&&Number(t.processing_centre_id)===branchId){b2cMsg('An outsourced test must go to a different branch from its originating branch.');return;}}const btn=$('b2cSubmit');btn.disabled=true;b2cMsg('Saving registration…',true);let barcodeImagePath=null;const uploadedBarcodePaths=[];for(const imageFile of (b2cBarcodeFiles||[])){const ext=(imageFile.name.split('.').pop()||'jpg').toLowerCase().replace(/[^a-z0-9]/g,'');const path=`${user.id}/${Date.now()}-${crypto.randomUUID()}.${ext}`;const upload=await db.storage.from('b2c-barcode-images').upload(path,imageFile,{contentType:imageFile.type,upsert:false});if(upload.error){btn.disabled=false;b2cMsg('Barcode image upload failed for '+imageFile.name+': '+upload.error.message);return;}uploadedBarcodePaths.push(path);}barcodeImagePath=uploadedBarcodePaths[0]||null;const payload={originating_branch_id:branchId,patient_name:$('b2cPatientName').value.trim(),patient_ref:$('b2cPatientRef').value.trim()||null,patient_age:$('b2cAge').value===''?null:Number($('b2cAge').value),patient_sex:$('b2cSex').value||null,ayus_barcode_value:$('b2cBarcode').value.trim()||null,ayus_reference:$('b2cAyusRef').value.trim()||null,barcode_image_path:barcodeImagePath,sample_type:$('b2cSampleType').value.trim()||null,request_date:$('b2cDate').value,gross_amount:gross,discount_amount:discount,payment_status:$('b2cPaymentStatus').value,payment_mode:$('b2cPaymentMode').value||null,payment_reference:$('b2cPaymentRef').value.trim()||null,invoice_reference:$('b2cPaymentRef').value.trim()||null,remarks:$('b2cRemarks').value.trim()||null,created_by:user.id};const {data:reg,error:re}=await db.from('b2c_registrations').insert(payload).select('id,registration_no').single();if(re){btn.disabled=false;b2cMsg('Registration not saved: '+re.message);return;}const testRows=b2cSelectedTests.map(t=>({registration_id:reg.id,test_id:t.test_id,test_name_snapshot:t.test_name,routing_type:t.routing_type,external_provider:t.external_provider||null,external_expected_tat_hours:t.external_provider==='thyrocare'?Number(t.external_expected_tat_hours||48):null,processing_centre_id:t.routing_type==='outsource'?Number(t.processing_centre_id):null,unit_price:Number(t.unit_price)}));const {error:te}=await db.from('b2c_registration_tests').insert(testRows);if(te){await db.from('b2c_registrations').delete().eq('id',reg.id);btn.disabled=false;b2cMsg('Tests could not be saved; the incomplete registration was rolled back. '+te.message);return;}const creatorLookup=await db.from('employee_directory').select('id,full_name').eq('auth_user_id',user.id).maybeSingle();let creatorEmployee=creatorLookup.data||null;if(!creatorEmployee&&user.email){const emailLookup=await db.from('employee_directory').select('id,full_name').ilike('login_email',user.email).maybeSingle();creatorEmployee=emailLookup.data||null;}const creatorName=creatorEmployee?.full_name||user.user_metadata?.full_name||user.email||'Authenticated user';await db.from('b2c_activity_events').insert({registration_id:reg.id,event_type:'registration_created',event_details:{registration_no:reg.registration_no,test_count:testRows.length,barcode_image_paths:uploadedBarcodePaths,employee_id:creatorEmployee?.id||null,employee_name_snapshot:creatorName},performed_by:user.id});const hasOutsource=testRows.some(t=>t.routing_type==='outsource');let syncWarning='';if(hasOutsource){const {data:syncCount,error:syncError}=await db.rpc('b2c_create_b2b_outsource_requests',{p_registration_id:reg.id});if(syncError)syncWarning=' B2C saved, but B2B auto-sync needs attention: '+syncError.message;else if(Number(syncCount||0)>0)syncWarning=` ${syncCount} B2B request(s) created for receiving-centre review.`;}btn.disabled=false;b2cMsg(`Registration ${reg.registration_no} saved successfully.${syncWarning}`,!syncWarning);$('b2cRegistrationForm').reset();await b2cLoadRegistrations();});
$('b2cPriceMasterRows')?.addEventListener('click',async e=>{
 const edit=e.target.closest('[data-b2c-edit-price]');
 if(!edit)return;
 const role=String(profile?.role||'').toLowerCase();
 if(!['admin','management'].includes(role)){b2cMsg('Only Management and Admin can edit existing branch prices.');return;}
 const row=edit.closest('[data-b2c-price-row]'),priceCell=row?.querySelector('[data-price-cell]');
 if(!row||!priceCell)return;
 const priceId=Number(edit.dataset.b2cEditPrice),current=Number(String(priceCell.textContent).replace(/[^0-9.]/g,''))||0;
 priceCell.innerHTML=`<input type="number" min="0" step="0.01" value="${current.toFixed(2)}" data-b2c-edit-value style="max-width:150px">`;
 const actions=edit.parentElement;
 actions.innerHTML='<button type="button" class="primary" data-b2c-save-price>Save</button> <button type="button" class="secondary" data-b2c-cancel-price>Cancel</button>';
});
$('b2cPriceMasterRows')?.addEventListener('click',async e=>{
 const cancel=e.target.closest('[data-b2c-cancel-price]');
 if(cancel){await b2cLoadPriceMaster();return;}
 const save=e.target.closest('[data-b2c-save-price]');
 if(!save)return;
 const role=String(profile?.role||'').toLowerCase();
 if(!['admin','management'].includes(role)){b2cMsg('Only Management and Admin can edit existing branch prices.');return;}
 const row=save.closest('[data-b2c-price-row]'),input=row?.querySelector('[data-b2c-edit-value]');
 const priceId=Number(row?.dataset.b2cPriceRow),price=Number(input?.value);
 if(!Number.isFinite(price)||price<0){b2cMsg('Enter a valid price.');return;}
 save.disabled=true;
 const {error}=await db.from('b2c_test_prices').update({price,updated_by:user.id,updated_at:new Date().toISOString()}).eq('id',priceId);
 if(error){b2cMsg('Price update failed: '+error.message);save.disabled=false;return;}
 b2cPriceCache.clear();
 b2cMsg('Branch test price updated successfully.',true);
 await b2cLoadPriceMaster();
});
$('b2cPriceRefresh')?.addEventListener('click',()=>void b2cLoadPriceMaster());$('b2cBranch')?.addEventListener('change',()=>{b2cPriceCache.clear();b2cLoadPriceMaster();});$('b2cRefresh')?.addEventListener('click',()=>void b2cLoadRegistrations());$('b2cSearch')?.addEventListener('input',b2cRenderRows);$('b2cStatusFilter')?.addEventListener('change',b2cRenderRows);
$('b2cRows')?.addEventListener('click',async e=>{
 const role=String(profile?.role||'').toLowerCase();
 const canManage=['admin','management'].includes(role);
 const edit=e.target.closest('[data-b2c-edit-registration]');
 if(edit){
  if(!canManage){b2cMsg('Only Management and Admin can edit registrations.');return;}
  const r=b2cRowsCache.find(x=>Number(x.id)===Number(edit.dataset.b2cEditRegistration));if(!r)return;
  const form=`<div class="b2c-edit-overlay" id="b2cEditOverlay"><div class="b2c-edit-dialog" role="dialog" aria-modal="true" aria-labelledby="b2cEditTitle"><h3 id="b2cEditTitle">Edit B2C registration — ${esc(r.registration_no||r.id)}</h3><div class="b2c-edit-grid">
  <label>Patient name<input id="b2cEditPatient" value="${esc(r.patient_name||'')}"></label>
  <label>Patient reference<input id="b2cEditPatientRef" value="${esc(r.patient_ref||'')}"></label>
  <label>Age<input id="b2cEditAge" type="number" min="0" value="${r.patient_age??''}"></label>
  <label>Sex<select id="b2cEditSex"><option value="">Not specified</option><option ${String(r.patient_sex||'').toLowerCase()==='male'?'selected':''}>Male</option><option ${String(r.patient_sex||'').toLowerCase()==='female'?'selected':''}>Female</option><option ${String(r.patient_sex||'').toLowerCase()==='other'?'selected':''}>Other</option></select></label>
  <label>Ayus barcode<input id="b2cEditBarcode" value="${esc(r.ayus_barcode_value||'')}"></label>
  <label>Ayus reference<input id="b2cEditAyusRef" value="${esc(r.ayus_reference||'')}"></label>
  <label>Sample type<input id="b2cEditSample" value="${esc(r.sample_type||'')}"></label>
  <label>Registration date<input id="b2cEditDate" type="date" value="${esc(r.request_date||'')}"></label>
  <label>Gross amount (₹)<input id="b2cEditGross" type="number" min="0" step="0.01" value="${Number(r.gross_amount||0)}"></label>
  <label>Discount (₹)<input id="b2cEditDiscount" type="number" min="0" step="0.01" value="${Number(r.discount_amount||0)}"></label>
  <label>Payment status<select id="b2cEditPaymentStatus"><option value="pending" ${r.payment_status==='pending'?'selected':''}>Pending</option><option value="paid" ${r.payment_status==='paid'?'selected':''}>Paid</option><option value="part_paid" ${r.payment_status==='part_paid'?'selected':''}>Part paid</option><option value="waived" ${r.payment_status==='waived'?'selected':''}>Waived</option></select></label>
  <label>Payment mode<select id="b2cEditPaymentMode"><option value="">Not specified</option>${['Cash','UPI','Card','Bank transfer','Other'].map(v=>`<option ${String(r.payment_mode||'').toLowerCase()===v.toLowerCase()?'selected':''}>${v}</option>`).join('')}</select></label>
  <label>Payment / invoice reference<input id="b2cEditPaymentRef" value="${esc(r.payment_reference||r.invoice_reference||'')}"></label>
  <label class="wide">Remarks<textarea id="b2cEditRemarks">${esc(r.remarks||'')}</textarea></label></div>
  <p class="b2c-edit-note">This edits registration and billing details. Existing test rows and issued billing history are not rewritten here.</p>
  <div class="b2c-edit-actions"><button type="button" class="primary" id="b2cEditSave">Save changes</button><button type="button" class="secondary" id="b2cEditCancel">Cancel</button></div></div></div>`;
  document.getElementById('b2cEditOverlay')?.remove();document.body.insertAdjacentHTML('beforeend',form);
  $('b2cEditCancel').onclick=()=> $('b2cEditOverlay')?.remove();
  $('b2cEditSave').onclick=async()=>{
   const gross=Number($('b2cEditGross').value||0),discount=Number($('b2cEditDiscount').value||0);
   if(!$('b2cEditPatient').value.trim()){b2cMsg('Patient name is required.');return;}
   if(gross<0||discount<0||discount>gross){b2cMsg('Check gross amount and discount.');return;}
   const save=$('b2cEditSave');save.disabled=true;
   const updates={patient_name:$('b2cEditPatient').value.trim(),patient_ref:$('b2cEditPatientRef').value.trim()||null,patient_age:$('b2cEditAge').value===''?null:Number($('b2cEditAge').value),patient_sex:$('b2cEditSex').value||null,ayus_barcode_value:$('b2cEditBarcode').value.trim()||null,ayus_reference:$('b2cEditAyusRef').value.trim()||null,sample_type:$('b2cEditSample').value.trim()||null,request_date:$('b2cEditDate').value,gross_amount:gross,discount_amount:discount,net_amount:Math.max(0,gross-discount),payment_status:$('b2cEditPaymentStatus').value,payment_mode:$('b2cEditPaymentMode').value.trim()||null,payment_reference:$('b2cEditPaymentRef').value.trim()||null,invoice_reference:$('b2cEditPaymentRef').value.trim()||null,remarks:$('b2cEditRemarks').value.trim()||null};
   const {error}=await db.from('b2c_registrations').update(updates).eq('id',r.id);
   if(error){save.disabled=false;b2cMsg('Registration update failed: '+error.message);return;}
   await db.from('b2c_activity_events').insert({registration_id:r.id,event_type:'registration_edited',event_details:{updated_fields:Object.keys(updates)},performed_by:user.id});
   $('b2cEditOverlay')?.remove();b2cMsg('B2C registration updated.',true);await b2cLoadRegistrations();
  };
  return;
 }
 const del=e.target.closest('[data-b2c-delete-registration]');
 if(del){
  if(!canManage){b2cMsg('Only Management and Admin can delete registrations.');return;}
  const r=b2cRowsCache.find(x=>Number(x.id)===Number(del.dataset.b2cDeleteRegistration));if(!r)return;
  if(!confirm(`Cancel registration ${r.registration_no||r.id} for ${r.patient_name}? This is a soft delete; the audit history and linked records will be retained.`))return;
  del.disabled=true;
  const {error}=await db.from('b2c_registrations').update({registration_status:'cancelled'}).eq('id',r.id);
  if(error){del.disabled=false;b2cMsg('Registration cancellation failed: '+error.message);return;}
  const audit=await db.from('b2c_activity_events').insert({registration_id:r.id,event_type:'registration_cancelled',event_details:{registration_no:r.registration_no,patient_name:r.patient_name,method:'soft_delete'},performed_by:user.id});
  if(audit.error){b2cMsg('Registration cancelled, but audit event insert failed: '+audit.error.message);return;}
  b2cMsg('Registration cancelled. Records and audit history retained.',true);await b2cLoadRegistrations();
 }
});
$('b2cRows')?.addEventListener('click',async e=>{const btn=e.target.closest('[data-b2c-accept]');if(!btn)return;btn.disabled=true;const id=Number(btn.dataset.b2cAccept);const {error}=await db.from('b2c_registrations').update({sample_accepted_at:new Date().toISOString(),sample_accepted_by:user.id,registration_status:'sample_accepted'}).eq('id',id);if(error){btn.disabled=false;b2cMsg('Sample acceptance failed: '+error.message);return;}await db.from('b2c_activity_events').insert({registration_id:id,event_type:'sample_accepted',event_details:{branch_id:branches.find(b=>Number(b.id)===Number(b2cRowsCache.find(r=>Number(r.id)===id)?.originating_branch_id))?.id||null},performed_by:user.id});b2cMsg('Sample accepted at the originating branch.',true);await b2cLoadRegistrations();});

// ---------------- B2B Sample Processing & Billing ----------------
const b2bCentres=[1,2,3];
const b2bCentreName=id=>({1:'UNOMED Kannur',2:'UNOMED Payyanur',3:'UNOMED Cherupuzha'}[Number(id)]||'Processing centre');
const b2bMoney=v=>'₹'+Number(v||0).toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2});
let b2bTestsCache=[],b2bRequestsCache=[],b2bRequestTestsCache=[],b2bInvoicesCache=[],b2bPriceCache=[],b2bSelectedTestIds=[],b2bStatusFilter='all',b2bSearchTerm='',b2bRegisterBranchFilter='all',b2bRegisterTestFilter='all',b2bRegisterDateFrom='',b2bRegisterDateTo='',b2bRequestPage=1,b2bRequestPageSize=10,b2bPriceSearchTerm='',b2bPriceCentreFilter='all',b2bPricePage=1,b2bPricePageSize=10;
function b2bMsg(id,text,ok=false){const el=$(id);if(el){el.textContent=text||'';el.style.color=ok?'#087b62':'#b4233d';}}
function b2bLocalDate(){const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');}
function b2bInitRequestDate(){const el=$('b2bRequestDate');if(el){const today=b2bLocalDate();el.max=today;if(!el.value)el.value=today;}}
function b2bFillTests(){const html='<option value="">Select test</option>'+b2bTestsCache.map(t=>`<option value="${t.id}">${esc(t.test_name)}</option>`).join('');['b2bTests','b2bPriceTest'].forEach(id=>{const el=$(id);if(el){const old=el.value;el.innerHTML=html;if(b2bTestsCache.some(t=>String(t.id)===old))el.value=old;}});b2bRenderSelectedTests();}
function b2bRenderSelectedTests(){const host=$('b2bSelectedTests');if(!host)return;const chosen=b2bSelectedTestIds.map(id=>b2bTestsCache.find(t=>Number(t.id)===Number(id))).filter(Boolean);host.innerHTML=chosen.length?chosen.map(t=>`<span class="b2b-test-chip">${esc(t.test_name)}<button type="button" data-b2b-remove-test="${t.id}" aria-label="Remove ${esc(t.test_name)}">×</button></span>`).join(''):'<span class="b2b-muted">No tests added yet.</span>';}
function b2bShowRegistrationReview(){const chosen=b2bSelectedTestIds.map(id=>b2bTestsCache.find(t=>Number(t.id)===Number(id))).filter(Boolean);const sender=profile.role==='branch_staff'?branches.find(b=>Number(b.id)===Number(profile.branch_id)):branches.find(b=>Number(b.id)===Number($('b2bSender').value));const details=[['Registration date',$('b2bRequestDate').value],['Sending branch',sender?.branch_name||''],['Processing centre',b2bCentreName($('b2bCentre').value)],['Patient',$('b2bPatient').value.trim()],['Age',$('b2bPatientAge').value+' years'],['Sex',$('b2bPatientSex').value],['Patient ID',$('b2bPatientRef').value.trim()||'Not provided'],['Sample details',$('b2bSampleDetails').value.trim()||'—']];$('b2bReviewDetails').innerHTML='<dl class="b2b-review-grid">'+details.map(([k,v])=>`<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')+'</dl><h5>Selected tests ('+chosen.length+')</h5><ol class="b2b-review-test-list">'+chosen.map(t=>`<li>${esc(t.test_name)}</li>`).join('')+'</ol>';show('b2bRegistrationReview',true);$('b2bConfirmRequest').focus();} 
async function b2bSubmitRegistration(){const sender=profile.role==='branch_staff'?Number(profile.branch_id):Number($('b2bSender').value);const requestDate=$('b2bRequestDate')?.value||b2bLocalDate();b2bMsg('b2bRequestMsg','Submitting registration…',true);$('b2bConfirmRequest').disabled=true;const {error}=await db.rpc('b2b_create_sample_request_multi',{p_sender_branch_id:sender,p_processing_centre_id:Number($('b2bCentre').value),p_patient_name:$('b2bPatient').value.trim(),p_patient_ref:$('b2bPatientRef').value.trim()||null,p_test_ids:b2bSelectedTestIds.map(Number),p_sample_details:$('b2bSampleDetails').value.trim()||null,p_request_date:requestDate,p_patient_age:Number($('b2bPatientAge').value),p_patient_sex:$('b2bPatientSex').value});$('b2bConfirmRequest').disabled=false;if(error){b2bMsg('b2bRequestMsg',error.message);return;}const form=$('b2bRequestForm');form.reset();b2bSelectedTestIds=[];b2bRenderSelectedTests();show('b2bRegistrationReview',false);b2bInitRequestDate();if(profile.role==='branch_staff')$('b2bSender').value=String(profile.branch_id);b2bMsg('b2bRequestMsg','Sample registration submitted successfully.',true);await loadB2BModule();}
function b2bEnsureDateFilterUI(){
 const rows=$('b2bRequestRows');if(!rows||$('b2bDateFilterToolbar'))return;
 const anchor=rows.closest('.b2b-table-wrap')||rows.closest('table')||rows.parentElement;if(!anchor)return;
 const toolbar=document.createElement('div');toolbar.id='b2bDateFilterToolbar';toolbar.className='b2b-date-filter-toolbar';
 toolbar.style.cssText='display:flex;flex-wrap:wrap;align-items:end;gap:10px;padding:12px;margin:12px 0;border:1px solid #dbe3ec;border-radius:12px;background:#f8fafc';
 toolbar.innerHTML=`<label style="display:grid;gap:4px;font-size:12px;font-weight:700">Report period<select id="b2bDatePreset" style="min-width:155px;padding:9px;border:1px solid #cbd5e1;border-radius:8px"><option value="today">Today</option><option value="7days">Last 7 days</option><option value="thismonth">Current month</option><option value="lastmonth">Last month</option><option value="custom">Custom date range</option></select></label><label style="display:grid;gap:4px;font-size:12px;font-weight:700">From<input id="b2bDateFromInput" type="date" style="padding:9px;border:1px solid #cbd5e1;border-radius:8px"></label><label style="display:grid;gap:4px;font-size:12px;font-weight:700">To<input id="b2bDateToInput" type="date" style="padding:9px;border:1px solid #cbd5e1;border-radius:8px"></label><button type="button" id="b2bApplyDateFilter" style="padding:10px 16px;border:0;border-radius:8px;background:#087a55;color:#fff;font-weight:700;cursor:pointer">Apply filter</button><span id="b2bDateFilterStatus" style="font-size:12px;color:#526071">Showing today's registrations plus older active work.</span>`;
 anchor.parentElement.insertBefore(toolbar,anchor);
 const preset=$('b2bDatePreset'),from=$('b2bDateFromInput'),to=$('b2bDateToInput');
 const today=b2bLocalDate();if(from)from.value=b2bRegisterDateFrom||today;if(to)to.value=b2bRegisterDateTo||today;
 preset?.addEventListener('change',()=>{const mode=preset.value,now=new Date();let start=new Date(now),end=new Date(now);if(mode==='7days')start.setDate(start.getDate()-6);else if(mode==='thismonth')start=new Date(now.getFullYear(),now.getMonth(),1);else if(mode==='lastmonth'){start=new Date(now.getFullYear(),now.getMonth()-1,1);end=new Date(now.getFullYear(),now.getMonth(),0);}else if(mode==='custom')return;const fmt=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');if(from)from.value=fmt(start);if(to)to.value=fmt(end);});
 $('b2bApplyDateFilter')?.addEventListener('click',async()=>{const a=from?.value||'',b=to?.value||'';if(!a||!b||a>b){b2bMsg('b2bGlobalMsg','Choose a valid From and To date.');return;}b2bRegisterDateFrom=a;b2bRegisterDateTo=b;b2bRequestPage=1;const status=$('b2bDateFilterStatus');if(status)status.textContent=`Loading registrations from ${a} to ${b}…`;await loadB2BModule();});
}
async function loadB2BModule(){
 if(!db||!profile)return;
 const role=String(profile.role||'').toLowerCase(),isAdmin=role==='admin',isFinance=['admin','management'].includes(role);
 b2bInitRequestDate();
 show('b2bAdminPanel',isAdmin);show('b2bFinancePanel',isFinance);show('b2bSenderWrap',role!=='branch_staff');
 const sender=$('b2bSender');if(sender){sender.innerHTML=branches.map(b=>`<option value="${b.id}">${esc(b.network)} — ${esc(b.branch_name)}</option>`).join('');if(role==='branch_staff')sender.value=String(profile.branch_id);}
 try{
  const {data:tests,error:te}=await db.from('b2b_tests').select('id,test_name,active').eq('active',true).order('test_name');
  if(te)throw te;
  b2bTestsCache=tests||[];
  // All roles start with today's registrations. Historical periods are fetched
  // only after the user selects a preset/custom range and clicks Apply.
  // Active operational work is always included, even when registered earlier,
  // so date filtering cannot hide pending collection/transit/processing work.
  b2bEnsureDateFilterUI();
  if(!b2bRegisterDateFrom&&!b2bRegisterDateTo){b2bRegisterDateFrom=b2bLocalDate();b2bRegisterDateTo=b2bLocalDate();}
  const allRequests=[];
  const requestPageSize=500;
  // Processing-centre branch staff see their own processing queue and sender
  // branches see their own registrations; Admin/Management retain their
  // consolidated scope. Supabase RLS remains authoritative for every query.
  for(let offset=0; ; offset+=requestPageSize){
    let requestQuery=db.from('b2b_sample_requests')
      .select('*').order('created_at',{ascending:false});
    if(role==='branch_staff' && Number.isFinite(Number(profile.branch_id))){
      const branchId=Number(profile.branch_id);
      requestQuery=b2bCentres.includes(branchId)?requestQuery.or(`sender_branch_id.eq.${branchId},processing_centre_id.eq.${branchId}`):requestQuery.eq('sender_branch_id',branchId);
    }
    const activeWorkOr='status.eq.pending,technical_status.in.(received,processing),lifecycle_stage.in.(awaiting_collection,assigned,in_transit,lab_processing)';
    if(b2bRegisterDateFrom&&b2bRegisterDateTo){
      // Keep the selected range grouped as AND, then OR it with older active
      // workflow records. This avoids accidentally excluding old pending work.
      requestQuery=requestQuery.or(`and(request_date.gte.${b2bRegisterDateFrom},request_date.lte.${b2bRegisterDateTo}),${activeWorkOr}`);
    }
    const {data:page,error:pageError}=await requestQuery
      .range(offset,offset+requestPageSize-1);
    if(pageError)throw pageError;
    allRequests.push(...(page||[]));
    if(!page||page.length<requestPageSize)break;
  }
  b2bRequestsCache=allRequests;
  // Fetch test lines in smaller batches to avoid oversized IN() requests.
  const requestIds=b2bRequestsCache.map(r=>r.id);
  b2bRequestTestsCache=[];
  for(let offset=0;offset<requestIds.length;offset+=150){
    const batchIds=requestIds.slice(offset,offset+150);
    const {data:requestTests,error:rte}=await db.from('b2b_sample_request_tests')
      .select('*').in('request_id',batchIds).order('id');
    if(rte)throw rte;
    b2bRequestTestsCache.push(...(requestTests||[]));
  }
  b2bFillTests();b2bPopulateRegisterFilters();renderB2BRequests();
  const counts={pending:0,accepted:0,rejected:0};b2bRequestsCache.forEach(r=>counts[r.status]=(counts[r.status]||0)+1);
  $('b2bKpis').innerHTML=[['Samples sent',b2bRequestsCache.length,'all'],['Pending',counts.pending,'pending'],['Accepted',counts.accepted,'accepted'],['Rejected',counts.rejected,'rejected']].map(([l,v,f])=>`<article role="button" tabindex="0" data-b2b-kpi-filter="${f}" aria-label="Filter register: ${l}"><small>${l} <span aria-hidden="true">↗</span></small><strong>${Number(v).toLocaleString('en-IN')}</strong></article>`).join('');
  if(isAdmin){const {data:prices,error:pe}=await db.from('b2b_test_prices').select('*').order('processing_centre_id');if(pe)throw pe;b2bPriceCache=prices||[];b2bPricePage=1;renderB2BPrices();}
  if(isFinance){const [{data:invoices,error:ie},{data:lines,error:le}]=await Promise.all([db.from('b2b_daily_invoices').select('*').order('invoice_date',{ascending:false}).limit(500),db.from('b2b_invoice_lines').select('*').order('created_at',{ascending:false}).limit(1000)]);if(ie)throw ie;if(le)throw le;b2bInvoicesCache=invoices||[];b2bInvoicePage=1;window.__b2bInvoiceLines=lines||[];renderB2BInvoices(b2bInvoicesCache,lines||[]);b2bInitExportFilters();}
 }catch(e){b2bMsg('b2bGlobalMsg',e.message||'Unable to load B2B module. Apply the B2B SQL migration first.');}
}
function b2bPopulateRegisterFilters(){
  const branchSelect=$('b2bRegisterBranch');
  if(branchSelect){const old=branchSelect.value||b2bRegisterBranchFilter;branchSelect.innerHTML='<option value="all">All sending branches</option>'+(branches||[]).filter(b=>b.active!==false).sort((a,b)=>a.branch_name.localeCompare(b.branch_name)).map(b=>`<option value="${b.id}">${esc(b.branch_name)}</option>`).join('');branchSelect.value=old||'all';}
  const testSelect=$('b2bRegisterTest');
  if(testSelect){const old=testSelect.value||b2bRegisterTestFilter;const names=new Map();b2bRequestTestsCache.forEach(t=>{if(t.test_id!=null&&t.test_name_snapshot)names.set(String(t.test_id),t.test_name_snapshot);});testSelect.innerHTML='<option value="all">All tests</option>'+[...names.entries()].sort((a,b)=>a[1].localeCompare(b[1])).map(([id,name])=>`<option value="${esc(id)}">${esc(name)}</option>`).join('');testSelect.value=old||'all';}
  if($('b2bRegisterDateFrom'))$('b2bRegisterDateFrom').value=b2bRegisterDateFrom;
  if($('b2bRegisterDateTo'))$('b2bRegisterDateTo').value=b2bRegisterDateTo;
}
function renderB2BRequests(){const host=$('b2bRequestRows');if(!host)return;const canReview=['admin','management'].includes(profile?.role)||b2bCentres.includes(Number(profile?.branch_id));const filtered=b2bRequestsCache.filter(r=>{const sender=branches.find(b=>Number(b.id)===Number(r.sender_branch_id));const tests=b2bRequestTestsCache.filter(t=>Number(t.request_id)===Number(r.id)).map(t=>t.test_name_snapshot).join(' ');const hay=[r.request_no,r.request_date,r.patient_name,r.patient_ref,r.patient_age,r.patient_sex,sender?.branch_name,b2bCentreName(r.processing_centre_id),tests,r.status,r.technical_status,r.rejection_reason].filter(v=>v!==null&&v!==undefined).join(' ').toLowerCase();const requestDate=String(r.request_date||'').slice(0,10);
const matchesBranch=b2bRegisterBranchFilter==='all'||String(r.sender_branch_id)===b2bRegisterBranchFilter;
const requestTests=b2bRequestTestsCache.filter(t=>Number(t.request_id)===Number(r.id));
const matchesTest=b2bRegisterTestFilter==='all'||requestTests.some(t=>String(t.test_id)===b2bRegisterTestFilter);
const activeWork=r.status==='pending'||['received','processing'].includes(String(r.technical_status||''))||['awaiting_collection','assigned','in_transit','lab_processing'].includes(String(r.lifecycle_stage||''));
const matchesFrom=!b2bRegisterDateFrom||requestDate>=b2bRegisterDateFrom;
const matchesTo=!b2bRegisterDateTo||requestDate<=b2bRegisterDateTo;
return (b2bStatusFilter==='all'||r.status===b2bStatusFilter)&&(!b2bSearchTerm||hay.includes(b2bSearchTerm))&&matchesBranch&&matchesTest&&(activeWork||(matchesFrom&&matchesTo));});const total=filtered.length,pages=Math.max(1,Math.ceil(total/b2bRequestPageSize));b2bRequestPage=Math.min(Math.max(1,b2bRequestPage),pages);const start=(b2bRequestPage-1)*b2bRequestPageSize,visible=filtered.slice(start,start+b2bRequestPageSize);if(!total){host.innerHTML=`<tr><td colspan="9">${b2bRequestsCache.length?'No matching sample registrations.':'No sample transfers found.'}</td></tr>`;}else{host.innerHTML=visible.map(r=>{const sender=branches.find(b=>Number(b.id)===Number(r.sender_branch_id));const pending=r.status==='pending'&&canReview&&(profile.role!=='branch_staff'||Number(profile.branch_id)===Number(r.processing_centre_id));return `<tr><td>${esc(r.request_no||('#'+r.id))}</td><td>${esc(r.request_date)}</td><td>${esc(sender?.branch_name||'Branch')}</td><td>${esc(b2bCentreName(r.processing_centre_id))}</td><td>${esc(r.patient_name)}<small class="b2b-muted">${r.patient_age!=null?` · ${esc(r.patient_age)} yrs`:''}${r.patient_sex?` · ${esc(r.patient_sex)}`:''}${r.patient_ref?` · ${esc(r.patient_ref)}`:''}</small></td><td>${esc((b2bRequestTestsCache.filter(t=>Number(t.request_id)===Number(r.id)).map(t=>t.test_name_snapshot).join(', '))||r.test_name_snapshot)}</td><td><span class="b2b-pill ${esc(r.status)}">${esc(r.status)}</span>${r.rejection_reason?`<small class="b2b-muted">${esc(r.rejection_reason)}</small>`:''}</td><td><span class="b2b-pill ${esc(r.status==='accepted'?(r.technical_status||'received'):r.status)}">${esc(r.status==='accepted'?({received:'Received',processing:'Processing',completed:'Completed',dispatched:'Dispatched'}[r.technical_status]||'Received'):(r.status==='pending'?'Awaiting acceptance':'Rejected'))}</span><small class="b2b-muted">Collection: ${esc(({awaiting_collection:'Awaiting collection',assigned:'Assigned to collector',in_transit:'In transit',lab_processing:'Received at lab',dispatched:'Dispatched',rejected:'Rejected'})[r.lifecycle_stage]||'Legacy / not tracked')}</small>${r.collected_at?`<small class="b2b-muted">Collected: ${esc(new Date(r.collected_at).toLocaleString('en-IN',{dateStyle:'short',timeStyle:'short'}))}</small>`:''}${r.lab_received_at?`<small class="b2b-muted">Lab received: ${esc(new Date(r.lab_received_at).toLocaleString('en-IN',{dateStyle:'short',timeStyle:'short'}))}</small>`:''}${r.processing_started_at?`<small class="b2b-muted">Started: ${esc(new Date(r.processing_started_at).toLocaleString('en-IN',{dateStyle:'short',timeStyle:'short'}))}</small>`:''}${r.completed_at?`<small class="b2b-muted">Completed: ${esc(new Date(r.completed_at).toLocaleString('en-IN',{dateStyle:'short',timeStyle:'short'}))}</small>`:''}${r.dispatched_at?`<small class="b2b-muted">Dispatched: ${esc(new Date(r.dispatched_at).toLocaleString('en-IN',{dateStyle:'short',timeStyle:'short'}))}</small>`:''}</td><td>${pending?`<div class="b2b-actions"><button type="button" data-b2b-action="accept" data-id="${r.id}">Accept</button><button type="button" class="secondary" data-b2b-action="reject" data-id="${r.id}">Reject</button></div>`:'—'}</td></tr>`;}).join('');}const info=$('b2bRequestPageInfo');if(info)info.textContent=total?`Showing ${start+1}–${Math.min(start+b2bRequestPageSize,total)} of ${total} registrations`:'Showing 0 registrations';const quickInfo=$('b2bQuickSearchInfo');
if(quickInfo){
 const role=String(profile?.role||'').toLowerCase();
 const isCentreStaff=role==='branch_staff'&&b2bCentres.includes(Number(profile?.branch_id));
 const scopeLabel=isCentreStaff?`${b2bCentreName(profile.branch_id)} processing queue`:'permitted registrations · search across all branches';
 quickInfo.textContent=b2bSearchTerm?`${total.toLocaleString('en-IN')} matching registrations`:`${b2bRequestsCache.length.toLocaleString('en-IN')} ${scopeLabel}`;
}const historySummary=$('b2bHistorySummaryText');if(historySummary)historySummary.textContent=b2bSearchTerm?`${total.toLocaleString('en-IN')} matching records · showing ${Math.min(b2bRequestPageSize,total)} per page`:`${b2bRequestsCache.length.toLocaleString('en-IN')} permitted records · selected date range plus older active work`;const dateStatus=$('b2bDateFilterStatus');if(dateStatus)dateStatus.textContent=`Showing ${b2bRegisterDateFrom||'all'} to ${b2bRegisterDateTo||'all'} plus older active work.`;const page=$('b2bRequestPageNumber');if(page)page.textContent=`Page ${b2bRequestPage} of ${pages}`;const prev=$('b2bRequestPrev'),next=$('b2bRequestNext');if(prev)prev.disabled=b2bRequestPage<=1;if(next)next.disabled=b2bRequestPage>=pages;}
function renderB2BPrices(){const host=$('b2bPriceRows');if(!host)return;const rows=b2bPriceCache.filter(p=>{const t=b2bTestsCache.find(x=>Number(x.id)===Number(p.test_id));const name=(t?.test_name||('Test '+p.test_id)).toLowerCase();return (!b2bPriceSearchTerm||name.includes(b2bPriceSearchTerm))&&(b2bPriceCentreFilter==='all'||String(p.processing_centre_id)===b2bPriceCentreFilter);});const pages=Math.max(1,Math.ceil(rows.length/b2bPricePageSize));b2bPricePage=Math.min(Math.max(1,b2bPricePage),pages);const start=(b2bPricePage-1)*b2bPricePageSize;const visible=rows.slice(start,start+b2bPricePageSize);host.innerHTML=visible.length?visible.map(p=>{const t=b2bTestsCache.find(x=>Number(x.id)===Number(p.test_id));const active=p.active!==false;return `<tr class="${active?'':'b2b-inactive-row'}"><td>${esc(b2bCentreName(p.processing_centre_id))}</td><td>${esc(t?.test_name||('Test '+p.test_id))}${t?.active===false?'<small class="b2b-muted">Catalogue inactive</small>':''}</td><td>${b2bMoney(p.test_price)}</td><td>${b2bMoney(p.amenities_cost)}</td><td><strong>${b2bMoney(Number(p.test_price)+Number(p.amenities_cost))}</strong></td><td><span class="b2b-pill ${active?'accepted':'rejected'}">${active?'Active':'Inactive'}</span></td><td class="b2b-price-actions"><button type="button" class="secondary" data-b2b-price-edit="${p.id}">Edit rate</button><button type="button" class="secondary" data-b2b-test-rename="${p.test_id}">Rename test</button>${active?`<button type="button" class="secondary" data-b2b-price-deactivate="${p.id}">Deactivate rate</button>`:''}${t?.active!==false?`<button type="button" class="secondary danger" data-b2b-test-deactivate="${p.test_id}">Deactivate test</button>`:''}</td></tr>`;}).join(''):'<tr><td colspan="7">No matching price records.</td></tr>';const info=$('b2bPricePageInfo');if(info)info.textContent=rows.length?`Showing ${start+1}–${Math.min(start+b2bPricePageSize,rows.length)} of ${rows.length}`:'Showing 0 records';const prev=$('b2bPricePrev'),next=$('b2bPriceNext');if(prev)prev.disabled=b2bPricePage<=1;if(next)next.disabled=b2bPricePage>=pages;}
let b2bFilteredInvoices=[];
function b2bInvoiceRequests(inv){return b2bRequestsCache.filter(r=>Number(r.sender_branch_id)===Number(inv.sender_branch_id)&&Number(r.processing_centre_id)===Number(inv.processing_centre_id)&&String(r.request_date).slice(0,10)===String(inv.invoice_date).slice(0,10));}
function b2bInvoiceLines(inv){const ids=new Set(b2bInvoiceRequests(inv).map(r=>Number(r.id)));return b2bRequestTestsCache.length?[]:[];}
function b2bGetInvoiceLines(inv){const reqs=b2bInvoiceRequests(inv),ids=new Set(reqs.map(r=>Number(r.id)));return (window.__b2bInvoiceLines||[]).filter(l=>ids.has(Number(l.request_id)));}
function b2bCsvCell(value){let v=String(value??'');if(/^[=+@\-]/.test(v))v="'"+v;return '"'+v.replace(/"/g,'""')+'"';}
function b2bDownloadBlob(content,type,filename){const blob=new Blob([content],{type});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=filename;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1500);}
function b2bExportFilterInvoices(){const mode=$('b2bExportMode')?.value||'month';let from='',to='';if(mode==='month'){const m=$('b2bExportMonth')?.value;if(!m){b2bMsg('b2bGlobalMsg','Select a month first.');return null;}from=m+'-01';const [y,mo]=m.split('-').map(Number);to=`${m}-${String(new Date(y,mo,0).getDate()).padStart(2,'0')}`;}else{from=$('b2bExportFrom')?.value||'';to=$('b2bExportTo')?.value||'';if(!from||!to||from>to){b2bMsg('b2bGlobalMsg','Select a valid From and To date.');return null;}}
 const sender=$('b2bExportSender')?.value||'all',centre=$('b2bExportCentre')?.value||'all',status=$('b2bExportStatus')?.value||'all';
 return b2bInvoicesCache.filter(i=>{const d=String(i.invoice_date||'').slice(0,10);return d>=from&&d<=to&&(sender==='all'||String(i.sender_branch_id)===sender)&&(centre==='all'||String(i.processing_centre_id)===centre)&&(status==='all'||String(i.status||'').toLowerCase()===status);}).sort((a,b)=>String(a.invoice_date).localeCompare(String(b.invoice_date))||String(a.invoice_no).localeCompare(String(b.invoice_no)));}
function b2bInvoiceCsvRows(invoices){const rows=[['Invoice No','Invoice Date','Sending Branch','Processing Centre','Patient Name','Patient ID','Age','Sex','Test','Test Price (INR)','Amenities (INR)','Line Total (INR)','Invoice Total (INR)','Paid (INR)','Outstanding (INR)','Payment Status']];invoices.forEach(inv=>{const sender=branches.find(x=>Number(x.id)===Number(inv.sender_branch_id))?.branch_name||'';const centre=b2bCentreName(inv.processing_centre_id);const reqMap=new Map(b2bInvoiceRequests(inv).map(r=>[Number(r.id),r]));const lines=b2bGetInvoiceLines(inv);lines.forEach(l=>{const req=reqMap.get(Number(l.request_id))||{};rows.push([inv.invoice_no,inv.invoice_date,sender,centre,l.patient_name_snapshot||req.patient_name||'',l.patient_ref_snapshot||req.patient_ref||'',req.patient_age??'',req.patient_sex||'',l.test_name_snapshot||'',Number(l.test_price_snapshot||0).toFixed(2),Number(l.amenities_snapshot||0).toFixed(2),Number(l.line_total||0).toFixed(2),Number(inv.subtotal||0).toFixed(2),Number(inv.paid_amount||0).toFixed(2),(Number(inv.subtotal||0)-Number(inv.paid_amount||0)).toFixed(2),inv.status||'']);});});return rows;}
function b2bDownloadCsv(invoices,filename){if(!invoices.length){b2bMsg('b2bGlobalMsg','No invoices match the selected period and filters.');return;}const rows=b2bInvoiceCsvRows(invoices);const csv='\ufeff'+rows.map(row=>row.map(b2bCsvCell).join(',')).join('\r\n');b2bDownloadBlob(csv,'text/csv;charset=utf-8;',filename+'.csv');}
function b2bPrintInvoices(invoices){if(!invoices.length){b2bMsg('b2bGlobalMsg','No invoices match the selected period and filters.');return;}const money=v=>'₹'+Number(v||0).toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2});const escHtml=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));const pages=invoices.map(inv=>{const sender=branches.find(x=>Number(x.id)===Number(inv.sender_branch_id))?.branch_name||'Branch';const centre=b2bCentreName(inv.processing_centre_id);const reqs=b2bInvoiceRequests(inv),reqMap=new Map(reqs.map(r=>[Number(r.id),r]));const lines=b2bGetInvoiceLines(inv);const body=lines.map((l,i)=>{const r=reqMap.get(Number(l.request_id))||{};return `<tr><td>${i+1}</td><td>${escHtml(l.patient_name_snapshot||r.patient_name||'')}</td><td>${escHtml(l.patient_ref_snapshot||r.patient_ref||'')}</td><td>${escHtml(r.patient_age??'—')} / ${escHtml(r.patient_sex||'—')}</td><td>${escHtml(l.test_name_snapshot||'')}</td><td class="num">${money(l.test_price_snapshot)}</td><td class="num">${money(l.amenities_snapshot)}</td><td class="num">${money(l.line_total)}</td></tr>`;}).join('');const total=Number(inv.subtotal||0),paid=Number(inv.paid_amount||0);return `<section class="invoice-page"><header><div><h1>UNOMED</h1><p>Medical Enterprises Pvt. Ltd.<br>Processing &amp; Laboratory Services</p></div><div class="invoice-title"><h2>B2B INVOICE</h2><b>${escHtml(inv.invoice_no)}</b><br>Invoice date: ${escHtml(inv.invoice_date)}</div></header><div class="parties"><div><b>BILLED BY / PROCESSING CENTRE</b><p><strong>${escHtml(centre)}</strong><br>UNOMED Medical Enterprises Pvt. Ltd.<br>Address: __________________________<br>GSTIN (if applicable): ______________</p></div><div><b>BILLED TO / SENDING BRANCH</b><p><strong>${escHtml(sender)}</strong><br>Address: __________________________<br>GSTIN (if applicable): ______________</p></div></div><div class="meta"><span><small>BILLING DATE</small><b>${escHtml(inv.invoice_date)}</b></span><span><small>PAYMENT STATUS</small><b>${escHtml(inv.status||'')}</b></span></div><h3>PATIENT &amp; TEST DETAILS</h3><table><thead><tr><th>#</th><th>Patient</th><th>Patient ID</th><th>Age / Sex</th><th>Test</th><th>Test Price</th><th>Amenities</th><th>Total</th></tr></thead><tbody>${body||'<tr><td colspan="8">No line details found</td></tr>'}</tbody></table><div class="totals"><div>Subtotal (Test price + amenities) <b>${money(total)}</b></div><div>Amount paid <b>${money(paid)}</b></div><div class="grand">BALANCE DUE <b>${money(total-paid)}</b></div></div><div class="foot"><div><b>PAYMENT DETAILS</b><p>Payment mode: ____________________<br>Payment reference: ________________<br>Paid on: _________________________</p></div><div><b>REMARKS / TERMS</b><p>Please quote the invoice number when making payment.<br>This invoice covers accepted B2B tests listed above.<br>Contact the issuing processing centre for queries.</p></div></div><div class="sign">For UNOMED Medical Enterprises Pvt. Ltd.<br><br><br>______________________________<br>Authorised signatory / Seal</div></section>`;}).join('');const html=`<!doctype html><html><head><meta charset="utf-8"><title>B2B Invoice</title><style>@page{size:A4;margin:14mm}*{box-sizing:border-box}body{font:10px Arial,sans-serif;color:#1d2d40;margin:0}.invoice-page{page-break-after:always;min-height:265mm}.invoice-page:last-child{page-break-after:auto}header{display:flex;justify-content:space-between;border-bottom:2px solid #087e8b;padding-bottom:14px;margin-bottom:18px}h1{font-size:23px;color:#12345a;margin:0 0 5px}h2{font-size:20px;color:#12345a;margin:0 0 8px}.invoice-title{text-align:right}p{line-height:1.6;color:#61758b}.parties,.foot{display:grid;grid-template-columns:1fr 1fr;border:1px solid #d7e2ed;margin:14px 0}.parties>div,.foot>div{padding:10px}.parties>div+div,.foot>div+div{border-left:1px solid #d7e2ed}.parties b,.foot b{display:block;background:#eef5fa;color:#12345a;padding:8px;margin:-10px -10px 8px}.meta{display:flex;gap:25px;background:#eef5fa;padding:12px;margin:14px 0}.meta span{display:flex;flex-direction:column;gap:5px}.meta small{color:#61758b}h3{color:#12345a;margin:18px 0 8px}table{width:100%;border-collapse:collapse;font-size:9px}th{background:#12345a;color:white;text-align:left}th,td{border:1px solid #d7e2ed;padding:8px 6px}.num{text-align:right}.totals{width:55%;margin:18px 0 18px auto}.totals div{display:flex;justify-content:space-between;padding:7px;border-bottom:1px solid #d7e2ed}.totals .grand{font-weight:bold;background:#eef5fa;color:#12345a;font-size:12px}.sign{margin-top:25px;font-weight:bold}.sign br{line-height:2}@media print{body{-webkit-print-color-adjust:exact;print-color-adjust:exact}}</style></head><body>${pages}<script>window.onload=()=>setTimeout(()=>window.print(),350);</script></body></html>`;const w=window.open('','_blank');if(!w){b2bMsg('b2bGlobalMsg','Allow pop-ups to generate the PDF invoice.');return;}w.document.open();w.document.write(html);w.document.close();}
function b2bRefreshExportSummary(){const rows=b2bFilteredInvoices;const amount=rows.reduce((s,i)=>s+Number(i.subtotal||0),0);const paid=rows.reduce((s,i)=>s+Number(i.paid_amount||0),0);const due=amount-paid;const el=$('b2bExportSummary');if(el)el.textContent=`${rows.length} invoice(s) · Total invoice amount ${b2bMoney(amount)} · Paid ${b2bMoney(paid)} · Outstanding ${b2bMoney(due)}. Totals reflect the selected date period, sending branch, processing centre and payment status.`;}
let b2bInvoicePage=1,b2bInvoicePageSize=10,b2bInvoiceLinePage=1,b2bInvoiceLinePageSize=10;
function renderB2BInvoices(invoices,lines){
 b2bFilteredInvoices=Array.isArray(invoices)?invoices:[];
 const host=$('b2bInvoiceRows');
 const totalAmount=b2bFilteredInvoices.reduce((s,i)=>s+Number(i.subtotal||0),0);
 const totalPaid=b2bFilteredInvoices.reduce((s,i)=>s+Number(i.paid_amount||0),0);
 const totalDue=totalAmount-totalPaid;
 const pageCount=Math.max(1,Math.ceil(b2bFilteredInvoices.length/b2bInvoicePageSize));
 b2bInvoicePage=Math.min(Math.max(1,b2bInvoicePage),pageCount);
 const offset=(b2bInvoicePage-1)*b2bInvoicePageSize;
 const pageRows=b2bFilteredInvoices.slice(offset,offset+b2bInvoicePageSize);
 if(host)host.innerHTML=b2bFilteredInvoices.length?pageRows.map(i=>{
  const sender=branches.find(b=>Number(b.id)===Number(i.sender_branch_id));
  return `<tr><td>${esc(i.invoice_no)}</td><td>${esc(i.invoice_date)}</td><td>${esc(sender?.branch_name||'Branch')}</td><td>${esc(b2bCentreName(i.processing_centre_id))}</td><td>${b2bMoney(i.subtotal)}</td><td>${b2bMoney(i.paid_amount)}</td><td><strong>${b2bMoney(Number(i.subtotal)-Number(i.paid_amount))}</strong></td><td><span class="b2b-pill ${esc(i.status)}">${esc(i.status)}</span></td><td><button type="button" class="secondary" data-b2b-export="${i.id}">CSV</button></td><td><button type="button" class="secondary" data-b2b-payment="${i.id}">Update paid</button></td></tr>`;
 }).join('')+`<tr class="b2b-invoice-total-row"><td colspan="4"><strong>FILTERED TOTAL · ${b2bFilteredInvoices.length} invoice(s)</strong></td><td><strong>${b2bMoney(totalAmount)}</strong></td><td><strong>${b2bMoney(totalPaid)}</strong></td><td><strong>${b2bMoney(totalDue)}</strong></td><td colspan="3">All filtered invoices</td></tr>`:'<tr><td colspan="10">No accepted samples have generated invoices yet.</td></tr>';
 const pager=$('b2bInvoicePager');
 if(pager){
  pager.innerHTML=`<div class="b2b-pager-meta">Showing <strong>${b2bFilteredInvoices.length?offset+1:0}–${Math.min(offset+b2bInvoicePageSize,b2bFilteredInvoices.length)}</strong> of <strong>${b2bFilteredInvoices.length}</strong> invoices</div><div class="b2b-pager-controls"><label>Rows per page <select id="b2bInvoicePageSize"><option value="10" ${b2bInvoicePageSize===10?'selected':''}>10</option><option value="20" ${b2bInvoicePageSize===20?'selected':''}>20</option><option value="50" ${b2bInvoicePageSize===50?'selected':''}>50</option><option value="100" ${b2bInvoicePageSize===100?'selected':''}>100</option></select></label><span>Page ${b2bInvoicePage} of ${pageCount}</span><button type="button" class="secondary" data-invoice-page="prev" ${b2bInvoicePage<=1?'disabled':''}>Previous</button><button type="button" class="secondary" data-invoice-page="next" ${b2bInvoicePage>=pageCount?'disabled':''}>Next</button></div>`;
  if(!pager.dataset.bound){
   pager.dataset.bound='1';
   pager.addEventListener('change',e=>{
    if(e.target?.id==='b2bInvoicePageSize'){b2bInvoicePageSize=Math.max(1,Number(e.target.value)||10);b2bInvoicePage=1;renderB2BInvoices(b2bFilteredInvoices,window.__b2bInvoiceLines||[]);}
   });
   pager.addEventListener('click',e=>{
    const btn=e.target.closest('[data-invoice-page]');if(!btn||btn.disabled)return;
    const pages=Math.max(1,Math.ceil(b2bFilteredInvoices.length/b2bInvoicePageSize));
    b2bInvoicePage=btn.dataset.invoicePage==='next'?Math.min(pages,b2bInvoicePage+1):Math.max(1,b2bInvoicePage-1);
    renderB2BInvoices(b2bFilteredInvoices,window.__b2bInvoiceLines||[]);
   });
  }
 }
 const visibleRequestIds=new Set(invoices.flatMap(i=>b2bInvoiceRequests(i).map(r=>Number(r.id))));
 const visibleLines=(lines||[]).filter(l=>visibleRequestIds.has(Number(l.request_id)));
 const lineHost=$('b2bInvoiceLineRows');
 const lineCount=visibleLines.length;
 const linePages=Math.max(1,Math.ceil(lineCount/b2bInvoiceLinePageSize));
 b2bInvoiceLinePage=Math.min(Math.max(1,b2bInvoiceLinePage),linePages);
 const lineOffset=(b2bInvoiceLinePage-1)*b2bInvoiceLinePageSize;
 const pageLines=visibleLines.slice(lineOffset,lineOffset+b2bInvoiceLinePageSize);
 if(lineHost)lineHost.innerHTML=pageLines.length?pageLines.map(l=>{
  const req=b2bRequestsCache.find(r=>Number(r.id)===Number(l.request_id));
  return `<tr><td>${esc(req?.request_date||'')}</td><td>${esc(branches.find(b=>Number(b.id)===Number(req?.sender_branch_id))?.branch_name||'')}</td><td>${esc(b2bCentreName(req?.processing_centre_id))}</td><td>${esc(l.patient_name_snapshot)}</td><td>${esc(l.test_name_snapshot)}</td><td>${b2bMoney(l.test_price_snapshot)}</td><td>${b2bMoney(l.amenities_snapshot)}</td><td><strong>${b2bMoney(l.line_total)}</strong></td></tr>`;
 }).join(''):'<tr><td colspan="8">No invoice lines for the selected filters.</td></tr>';
 const lineSummary=$('b2bInvoiceLineSummary');
 if(lineSummary)lineSummary.textContent=`${lineCount.toLocaleString('en-IN')} patient-wise / test-wise invoice lines · showing ${Math.min(b2bInvoiceLinePageSize,lineCount)} per page`;
 const linePager=$('b2bInvoiceLinePager');
 if(linePager){
  linePager.innerHTML=`<div class="b2b-pager-meta">Showing <strong>${lineCount?lineOffset+1:0}–${Math.min(lineOffset+b2bInvoiceLinePageSize,lineCount)}</strong> of <strong>${lineCount.toLocaleString('en-IN')}</strong> invoice lines</div><div class="b2b-pager-controls"><label>Rows per page <select id="b2bInvoiceLinePageSize"><option value="10" ${b2bInvoiceLinePageSize===10?'selected':''}>10</option><option value="20" ${b2bInvoiceLinePageSize===20?'selected':''}>20</option><option value="50" ${b2bInvoiceLinePageSize===50?'selected':''}>50</option><option value="100" ${b2bInvoiceLinePageSize===100?'selected':''}>100</option></select></label><span>Page ${b2bInvoiceLinePage} of ${linePages}</span><button type="button" class="secondary" data-invoice-line-page="prev" ${b2bInvoiceLinePage<=1?'disabled':''}>Previous</button><button type="button" class="secondary" data-invoice-line-page="next" ${b2bInvoiceLinePage>=linePages?'disabled':''}>Next</button></div>`;
  if(!linePager.dataset.bound){
   linePager.dataset.bound='1';
   linePager.addEventListener('change',e=>{if(e.target?.id==='b2bInvoiceLinePageSize'){b2bInvoiceLinePageSize=Math.max(1,Number(e.target.value)||10);b2bInvoiceLinePage=1;renderB2BInvoices(b2bFilteredInvoices,window.__b2bInvoiceLines||[]);}});
   linePager.addEventListener('click',e=>{const btn=e.target.closest('[data-invoice-line-page]');if(!btn||btn.disabled)return;const max=Math.max(1,Math.ceil(visibleLines.length/b2bInvoiceLinePageSize));b2bInvoiceLinePage=btn.dataset.invoiceLinePage==='next'?Math.min(max,b2bInvoiceLinePage+1):Math.max(1,b2bInvoiceLinePage-1);renderB2BInvoices(b2bFilteredInvoices,window.__b2bInvoiceLines||[]);});
  }
 }
}
$('b2bPriceSearch')?.addEventListener('input',e=>{b2bPriceSearchTerm=String(e.target.value||'').trim().toLowerCase();b2bPricePage=1;renderB2BPrices();});
$('b2bPriceCentreFilter')?.addEventListener('change',e=>{b2bPriceCentreFilter=e.target.value||'all';b2bPricePage=1;renderB2BPrices();});
$('b2bPricePageSize')?.addEventListener('change',e=>{b2bPricePageSize=Math.max(1,Number(e.target.value)||10);b2bPricePage=1;renderB2BPrices();});
$('b2bPricePrev')?.addEventListener('click',()=>{b2bPricePage=Math.max(1,b2bPricePage-1);renderB2BPrices();});
$('b2bPriceNext')?.addEventListener('click',()=>{b2bPricePage+=1;renderB2BPrices();});
$('b2bRegisterSearch')?.addEventListener('input',e=>{b2bSearchTerm=String(e.target.value||'').trim().toLowerCase();b2bRequestPage=1;renderB2BRequests();});
$('b2bQuickSearch')?.addEventListener('input',e=>{b2bSearchTerm=String(e.target.value||'').trim().toLowerCase();if($('b2bRegisterSearch'))$('b2bRegisterSearch').value=e.target.value||'';b2bRequestPage=1;const history=$('b2bHistoryDetails');if(history&&b2bSearchTerm)history.open=true;renderB2BRequests();});
$('b2bQuickSearchClear')?.addEventListener('click',()=>{b2bSearchTerm='';if($('b2bQuickSearch'))$('b2bQuickSearch').value='';if($('b2bRegisterSearch'))$('b2bRegisterSearch').value='';b2bRequestPage=1;renderB2BRequests();const history=$('b2bHistoryDetails');if(history)history.open=false;$('b2bQuickSearch')?.focus();});
$('b2bRefreshTracking')?.addEventListener('click',()=>void loadB2BModule());
$('b2bQuickSearchView')?.addEventListener('click',()=>{const history=$('b2bHistoryDetails');if(history)history.open=true;requestAnimationFrame(()=>$('b2bRequestRows')?.closest('.b2b-table-wrap')?.scrollIntoView({behavior:'smooth',block:'start'}));});
$('b2bRegisterSearchClear')?.addEventListener('click',()=>{b2bSearchTerm='';if($('b2bRegisterSearch'))$('b2bRegisterSearch').value='';b2bRequestPage=1;renderB2BRequests();$('b2bRegisterSearch')?.focus();});
$('b2bRegisterBranch')?.addEventListener('change',e=>{b2bRegisterBranchFilter=e.target.value||'all';b2bRequestPage=1;renderB2BRequests();});
$('b2bRegisterTest')?.addEventListener('change',e=>{b2bRegisterTestFilter=e.target.value||'all';b2bRequestPage=1;renderB2BRequests();});
$('b2bRegisterDateFrom')?.addEventListener('change',e=>{b2bRegisterDateFrom=e.target.value||'';b2bRequestPage=1;renderB2BRequests();});
$('b2bRegisterDateTo')?.addEventListener('change',e=>{b2bRegisterDateTo=e.target.value||'';b2bRequestPage=1;renderB2BRequests();});
$('b2bRegisterClearFilters')?.addEventListener('click',async()=>{b2bRegisterBranchFilter='all';b2bRegisterTestFilter='all';b2bRegisterDateFrom=b2bLocalDate();b2bRegisterDateTo=b2bLocalDate();b2bSearchTerm='';if($('b2bRegisterBranch'))$('b2bRegisterBranch').value='all';if($('b2bRegisterTest'))$('b2bRegisterTest').value='all';if($('b2bRegisterDateFrom'))$('b2bRegisterDateFrom').value=b2bRegisterDateFrom;if($('b2bRegisterDateTo'))$('b2bRegisterDateTo').value=b2bRegisterDateTo;if($('b2bDateFromInput'))$('b2bDateFromInput').value=b2bRegisterDateFrom;if($('b2bDateToInput'))$('b2bDateToInput').value=b2bRegisterDateTo;if($('b2bRegisterSearch'))$('b2bRegisterSearch').value='';if($('b2bQuickSearch'))$('b2bQuickSearch').value='';b2bRequestPage=1;await loadB2BModule();});

$('b2bRequestPageSize')?.addEventListener('change',e=>{b2bRequestPageSize=Math.max(1,Number(e.target.value)||10);b2bRequestPage=1;renderB2BRequests();});
$('b2bRequestPrev')?.addEventListener('click',()=>{b2bRequestPage=Math.max(1,b2bRequestPage-1);renderB2BRequests();});
$('b2bRequestNext')?.addEventListener('click',()=>{b2bRequestPage+=1;renderB2BRequests();});
$('b2bSection')?.addEventListener('click',e=>{const filter=e.target.closest('[data-b2b-filter]');const kpi=e.target.closest('[data-b2b-kpi-filter]');if(filter||kpi){b2bStatusFilter=(filter||kpi).dataset.b2bFilter||(kpi?.dataset.b2bKpiFilter)||'all';b2bRequestPage=1;document.querySelectorAll('#b2bSection [data-b2b-filter]').forEach(x=>x.classList.toggle('active',x.dataset.b2bFilter===b2bStatusFilter));const search=$('b2bRegisterSearch');if(search)search.scrollIntoView({behavior:'smooth',block:'nearest'});renderB2BRequests();}});
$('b2bKpis')?.addEventListener('keydown',e=>{if((e.key==='Enter'||e.key===' ')&&e.target.matches('[data-b2b-kpi-filter]')){e.preventDefault();e.target.click();}});
$('b2bAddTest')?.addEventListener('click',()=>{const sel=$('b2bTests'),id=Number(sel?.value);if(!id){b2bMsg('b2bRequestMsg','Choose a test before adding it.');return;}if(b2bSelectedTestIds.includes(id)){b2bMsg('b2bRequestMsg','This test is already added.');return;}b2bSelectedTestIds.push(id);sel.value='';b2bRenderSelectedTests();b2bMsg('b2bRequestMsg','Test added.');});
$('b2bSelectedTests')?.addEventListener('click',e=>{const b=e.target.closest('[data-b2b-remove-test]');if(!b)return;b2bSelectedTestIds=b2bSelectedTestIds.filter(id=>Number(id)!==Number(b.dataset.b2bRemoveTest));b2bRenderSelectedTests();});
$('b2bRequestForm')?.addEventListener('submit',e=>{e.preventDefault();if(!e.target.reportValidity())return;const requestDate=$('b2bRequestDate')?.value||b2bLocalDate();if(!requestDate||requestDate>b2bLocalDate()){b2bMsg('b2bRequestMsg','Select a valid sample registration date (today or earlier).');return;}if(!b2bSelectedTestIds.length){b2bMsg('b2bRequestMsg','Add at least one test before reviewing.');return;}b2bShowRegistrationReview();});
$('b2bConfirmRequest')?.addEventListener('click',b2bSubmitRegistration);
$('b2bEditRequest')?.addEventListener('click',()=>show('b2bRegistrationReview',false));
$('b2bRequestRows')?.addEventListener('click',async e=>{const b=e.target.closest('[data-b2b-action]');if(!b)return;let reason=null;if(b.dataset.b2bAction==='reject'){reason=prompt('Enter the rejection reason (required):');if(!reason||!reason.trim())return;}if(b.dataset.b2bAction==='accept'&&!confirm('Accept this sample? Billing will be generated using the current Admin-approved rate.'))return;const {error}=await db.rpc('b2b_review_sample_request',{p_request_id:Number(b.dataset.id),p_action:b.dataset.b2bAction==='accept'?'accepted':'rejected',p_rejection_reason:reason});if(error){b2bMsg('b2bGlobalMsg',error.message);return;}b2bMsg('b2bGlobalMsg',b.dataset.b2bAction==='accept'?'Sample accepted and added to the daily B2B invoice.':'Sample rejected. No charge created.',true);await loadB2BModule();});
$('b2bTestForm')?.addEventListener('submit',async e=>{e.preventDefault();if(profile.role!=='admin')return;const name=$('b2bNewTest').value.trim();const {error}=await db.from('b2b_tests').insert({test_name:name,created_by:user.id});if(error){b2bMsg('b2bAdminMsg',error.message);return;}e.target.reset();b2bMsg('b2bAdminMsg','Test added to common catalogue.',true);await loadB2BModule();});
$('b2bPriceForm')?.addEventListener('submit',async e=>{e.preventDefault();if(profile.role!=='admin')return;const payload={processing_centre_id:Number($('b2bPriceCentre').value),test_id:Number($('b2bPriceTest').value),test_price:Number($('b2bTestPrice').value),amenities_cost:Number($('b2bAmenities').value),active:true,updated_by:user.id,updated_at:new Date().toISOString()};const {error}=await db.from('b2b_test_prices').upsert(payload,{onConflict:'processing_centre_id,test_id'});if(error){b2bMsg('b2bAdminMsg',error.message);return;}b2bMsg('b2bAdminMsg','Processing-centre pricing saved.',true);await loadB2BModule();});
$('b2bPriceRows')?.addEventListener('click',async e=>{const edit=e.target.closest('[data-b2b-price-edit]');if(edit){const p=b2bPriceCache.find(x=>String(x.id)===edit.dataset.b2bPriceEdit);if(!p)return;$('b2bPriceCentre').value=p.processing_centre_id;$('b2bPriceTest').value=p.test_id;$('b2bTestPrice').value=p.test_price;$('b2bAmenities').value=p.amenities_cost;$('b2bPriceForm').scrollIntoView({behavior:'smooth',block:'center'});return;}const rename=e.target.closest('[data-b2b-test-rename]');if(rename){const t=b2bTestsCache.find(x=>String(x.id)===rename.dataset.b2bTestRename);if(!t)return;const name=prompt('Edit common test name:',t.test_name);if(name===null||!name.trim())return;const {error}=await db.from('b2b_tests').update({test_name:name.trim()}).eq('id',t.id);if(error){b2bMsg('b2bAdminMsg',error.message);return;}b2bMsg('b2bAdminMsg','Test name updated. Existing invoice snapshots remain unchanged.',true);await loadB2BModule();return;}const dr=e.target.closest('[data-b2b-price-deactivate]');if(dr){const p=b2bPriceCache.find(x=>String(x.id)===dr.dataset.b2bPriceDeactivate);if(!p||!confirm('Deactivate this centre-specific rate? Historical invoices will remain unchanged.'))return;const {error}=await db.from('b2b_test_prices').update({active:false,updated_by:user.id,updated_at:new Date().toISOString()}).eq('id',p.id);if(error){b2bMsg('b2bAdminMsg',error.message);return;}b2bMsg('b2bAdminMsg','Processing-centre rate deactivated.',true);await loadB2BModule();return;}const dt=e.target.closest('[data-b2b-test-deactivate]');if(dt){const t=b2bTestsCache.find(x=>String(x.id)===dt.dataset.b2bTestDeactivate);if(!t||!confirm('Deactivate this test from the common catalogue? It will no longer be available for new registrations. Historical records remain.'))return;const {error}=await db.from('b2b_tests').update({active:false}).eq('id',t.id);if(error){b2bMsg('b2bAdminMsg',error.message);return;}b2bMsg('b2bAdminMsg','Test deactivated from the common catalogue.',true);await loadB2BModule();}});
$('b2bInvoiceRows')?.addEventListener('click',async e=>{const exportButton=e.target.closest('[data-b2b-export]');const pdfButton=e.target.closest('[data-b2b-pdf]');if(exportButton||pdfButton){const inv=b2bInvoicesCache.find(x=>String(x.id)===(exportButton||pdfButton).dataset[exportButton?'b2bExport':'b2bPdf']);if(!inv)return;if(exportButton)b2bDownloadCsv([inv],inv.invoice_no||'B2B-invoice');else b2bPrintInvoices([inv]);return;}const b=e.target.closest('[data-b2b-payment]');if(!b)return;const invoice=b2bInvoicesCache.find(x=>String(x.id)===b.dataset.b2bPayment);if(!invoice)return;const paid=prompt(`Enter total paid amount for ${invoice.invoice_no}`,String(invoice.paid_amount||0));if(paid===null)return;const amount=Number(paid);if(!Number.isFinite(amount)||amount<0){b2bMsg('b2bGlobalMsg','Enter a valid paid amount.');return;}const {error}=await db.rpc('b2b_update_invoice_payment',{p_invoice_id:Number(invoice.id),p_paid_amount:amount});if(error){b2bMsg('b2bGlobalMsg',error.message);return;}b2bMsg('b2bGlobalMsg','Invoice payment updated.',true);await loadB2BModule();});
function b2bInitExportFilters(){const sender=$('b2bExportSender');if(sender&&sender.options.length<=1)branches.forEach(b=>sender.add(new Option(b.branch_name,String(b.id))));const month=$('b2bExportMonth');if(month&&!month.value){const now=new Date();month.value=`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}`;}const mode=$('b2bExportMode');if(mode&&!mode.dataset.bound){mode.dataset.bound='1';mode.addEventListener('change',()=>{const monthly=mode.value==='month';show('b2bExportMonthWrap',monthly);show('b2bExportFromWrap',!monthly);show('b2bExportToWrap',!monthly);});}const apply=$('b2bApplyExportFilters');if(apply&&!apply.dataset.bound){apply.dataset.bound='1';apply.addEventListener('click',()=>{const rows=b2bExportFilterInvoices();if(!rows)return;b2bFilteredInvoices=rows;b2bInvoicePage=1;b2bInvoiceLinePage=1;b2bRefreshExportSummary();renderB2BInvoices(rows,window.__b2bInvoiceLines||[]);});}const csv=$('b2bExportCsv');if(csv&&!csv.dataset.bound){csv.dataset.bound='1';csv.addEventListener('click',()=>{if(!b2bFilteredInvoices.length){const rows=b2bExportFilterInvoices();if(!rows)return;b2bFilteredInvoices=rows;}const label=$('b2bExportMode').value==='month'?$('b2bExportMonth').value:`${$('b2bExportFrom').value}_to_${$('b2bExportTo').value}`;b2bDownloadCsv(b2bFilteredInvoices,`B2B_Invoices_${label}`);});}const pdf=$('b2bExportPdf');if(pdf&&!pdf.dataset.bound){pdf.dataset.bound='1';pdf.addEventListener('click',()=>{if(!b2bFilteredInvoices.length){const rows=b2bExportFilterInvoices();if(!rows)return;b2bFilteredInvoices=rows;}b2bPrintInvoices(b2bFilteredInvoices);});}if(!b2bFilteredInvoices.length)b2bFilteredInvoices=b2bInvoicesCache.slice();b2bRefreshExportSummary();}


// ---------------- Lab Technical Operations & QC Compliance ----------------
let techopsSamples=[],techopsWorklistPage=1,techopsWorklistPageSize=25,techopsWorklistTotalCount=0,techopsTemplates=[],techopsQcRecords=[],techopsTestCatalog=[],techopsTestsByRequest=new Map(),techopsTestLinesByRequest=new Map(),techopsTatHistory=new Map(),techopsB2cTests=[],techopsB2cRegistrations=new Map(),techopsB2cStageEvents=new Map(),techopsEmployeeNames=new Map(),techopsAuthEmployeeNames=new Map(),techopsAuthEmployeeIds=new Map(),techopsB2cRegistrationEvents=new Map(),techopsB2cTatExportRows=[],techopsPendingDrilldownExportRows=[],techopsPendingDrilldownFileBase='pending-samples',techopsSla={routine_lab_minutes:60,special_lab_minutes:3780,normal_transit_minutes:60,kannur_transit_minutes:120,special_test_names:[],test_sla_minutes:{}};
const techopsFmtDuration=(mins)=>{if(mins==null||!Number.isFinite(Number(mins)))return '—';const n=Math.max(0,Math.round(Number(mins)));if(n<60)return `${n} min`;const d=Math.floor(n/1440),h=Math.floor((n%1440)/60),m=n%60;return d?`${d}d ${h}h`:`${h}h ${m}m`;};
const techopsFmtPreciseDuration=(mins)=>{if(mins==null||!Number.isFinite(Number(mins)))return '—';const seconds=Math.max(0,Math.round(Number(mins)*60));if(seconds<60)return `${seconds} sec`;const days=Math.floor(seconds/86400),hours=Math.floor((seconds%86400)/3600),minutes=Math.floor((seconds%3600)/60),remaining=seconds%60;if(days)return `${days}d ${hours}h ${minutes}m`;if(hours)return `${hours}h ${minutes}m ${remaining} sec`;return `${minutes} min ${remaining} sec`;};
const techopsStatusLabel=s=>({received:'Received',processing:'In process',completed:'Completed',dispatched:'Dispatched'}[s]||s||'Received');
function techopsTab(tab){$('techopsTatPanel')?.classList.toggle('hidden',tab!=='tat');$('techopsQcPanel')?.classList.toggle('hidden',tab!=='qc');document.querySelectorAll('[data-tech-tab]').forEach(b=>b.classList.toggle('active',b.dataset.techTab===tab));}

function techopsMinutesFromInputs(prefix){return Number($(prefix+'H')?.value||0)*60+Number($(prefix+'M')?.value||0);}
function techopsSetTimeInputs(prefix,value){const n=Math.max(0,Number(value)||0);$(prefix+'H').value=Math.floor(n/60);$(prefix+'M').value=n%60;}
function techopsFillSlaForm(){techopsSetTimeInputs('techSlaRoutine',techopsSla.routine_lab_minutes);techopsSetTimeInputs('techSlaSpecial',techopsSla.special_lab_minutes);techopsSetTimeInputs('techSlaTransit',techopsSla.normal_transit_minutes);techopsSetTimeInputs('techSlaKannur',techopsSla.kannur_transit_minutes);if($('techSlaSpecialTests'))$('techSlaSpecialTests').value=(techopsSla.special_test_names||[]).join('\n');}
async function loadTechopsSla(){const {data,error}=await db.from('lab_tat_sla_settings').select('routine_lab_minutes,special_lab_minutes,normal_transit_minutes,kannur_transit_minutes,special_test_names,test_sla_minutes').eq('id',1).maybeSingle();if(error)throw error;if(data)techopsSla={...techopsSla,...data};techopsFillSlaForm();}
function techopsIsSpecial(r){const names=techopsTestsByRequest.get(Number(r.id))||[],special=(techopsSla.special_test_names||[]).map(x=>String(x).trim().toLowerCase()).filter(Boolean);return names.some(n=>special.includes(String(n).trim().toLowerCase()));}
function techopsTestHistoryKey(testId,centreId){return `${Number(centreId)||0}:${Number(testId)||0}`;}
function techopsResolveTestLimit(name,testId,centreId){const key=String(name||'').trim().toLowerCase(),configured=Number(techopsSla.test_sla_minutes?.[key]);if(Number.isFinite(configured)&&configured>0)return {minutes:configured,source:'Configured test SLA'};const history=techopsTatHistory.get(techopsTestHistoryKey(testId,centreId));if(history?.count>0&&Number.isFinite(history.average_minutes)&&history.average_minutes>0)return {minutes:history.average_minutes,source:`Historical average (${history.count} completed)`};const special=(techopsSla.special_test_names||[]).some(n=>String(n).trim().toLowerCase()===key);return {minutes:special?Number(techopsSla.special_lab_minutes):Number(techopsSla.routine_lab_minutes),source:special?'Special default':'Routine default'};}
function techopsLabLimit(r){const lines=techopsTestLinesByRequest.get(Number(r.id))||[];const limits=lines.map(x=>techopsResolveTestLimit(x.test_name_snapshot,x.test_id,r.processing_centre_id).minutes).filter(v=>Number.isFinite(v)&&v>0);if(limits.length)return Math.max(...limits);const names=techopsTestsByRequest.get(Number(r.id))||[];const custom=names.map(n=>Number(techopsSla.test_sla_minutes?.[String(n).trim().toLowerCase()])).filter(v=>Number.isFinite(v)&&v>0);return custom.length?Math.max(...custom):(techopsIsSpecial(r)?Number(techopsSla.special_lab_minutes):Number(techopsSla.routine_lab_minutes));}
function techopsTransitLimit(r){const sender=branches.find(b=>Number(b.id)===Number(r.sender_branch_id))?.branch_name||'',centre=branches.find(b=>Number(b.id)===Number(r.processing_centre_id))?.branch_name||'';return /kannur/i.test(sender+' '+centre)?Number(techopsSla.kannur_transit_minutes):Number(techopsSla.normal_transit_minutes);}
function techopsIsOverdue(r){const now=Date.now(),labStart=r.lab_received_at?new Date(r.lab_received_at).getTime():null,closed=String(r.technical_status||'').toLowerCase()==='dispatched'||!!r.dispatched_at,labEnd=closed&&r.dispatched_at?new Date(r.dispatched_at).getTime():now,transitStart=r.collected_at?new Date(r.collected_at).getTime():null,transitEnd=labStart||now;const labLate=labStart!=null&&(labEnd-labStart)/60000>techopsLabLimit(r);const transitLate=transitStart!=null&&(transitEnd-transitStart)/60000>techopsTransitLimit(r);return labLate||transitLate;}
function techopsStageLabel(s){return ({registered:'Registered',sample_collected:'Sample collected',sample_accepted:'Sample accepted',processing:'Processing',processing_completed:'Processing completed',result_entry:'Result entry',technical_verification:'Technical verification',report_ready:'Report ready',delivered:'Delivered',dispatched:'Delivered',rejected:'Rejected',recollection_required:'Recollection required',cancelled:'Cancelled'})[String(s||'').toLowerCase()]||String(s||'').replaceAll('_',' ');}
function techopsB2cTimeline(line,now=Date.now()){
 const reg=line.registration||{},events=(techopsB2cStageEvents.get(Number(line.id))||[]).slice().sort((a,b)=>new Date(a.changed_at)-new Date(b.changed_at));
 const registrationEvent=techopsB2cRegistrationEvents.get(Number(reg.id))||null;const registrationAuthId=registrationEvent?.performed_by||reg.created_by||null;const registeredEmployee=registrationEvent?.event_details?.employee_name_snapshot||techopsAuthEmployeeNames.get(String(registrationAuthId||''))||null;const registeredEmployeeId=registrationEvent?.event_details?.employee_id||techopsAuthEmployeeIds.get(String(registrationAuthId||''))||null;const stamps=[{stage:'registered',at:reg.created_at||line.created_at||null,employee:registeredEmployee,employee_id:registeredEmployeeId,changed_by:registrationAuthId,remarks:registrationEvent?.event_details?.remarks||null}];
 events.forEach(e=>{if(e.to_stage&&e.changed_at)stamps.push({stage:e.to_stage,at:e.changed_at,employee:e.employee_name_snapshot||techopsEmployeeNames.get(Number(e.employee_id))||null,employee_id:e.employee_id||null,changed_by:e.changed_by||null,remarks:e.remarks||null});});
 const fieldMap={sample_accepted:line.lab_received_at,processing:line.processing_started_at,processing_completed:line.completed_at,technical_verification:line.technical_verified_at,report_ready:line.report_ready_at,delivered:line.delivered_at||line.result_dispatched_at};
 Object.entries(fieldMap).forEach(([stage,at])=>{if(at&&!stamps.some(x=>x.stage===stage))stamps.push({stage,at});});
 stamps.sort((a,b)=>new Date(a.at||0)-new Date(b.at||0));
 const unique=[];stamps.forEach(x=>{if(!x.at)return;const prior=unique.find(y=>y.stage===x.stage);if(prior){if(new Date(x.at)<new Date(prior.at))prior.at=x.at;}else unique.push({...x});});
 const delivered=String(line.workflow_stage||line.test_status||'').toLowerCase()==='delivered'||!!line.delivered_at||!!line.result_dispatched_at;
 const end=delivered?(line.delivered_at||line.result_dispatched_at||unique.filter(x=>x.stage==='delivered').at(-1)?.at):null;
 const timeline=unique.filter(x=>!['rejected','recollection_required','cancelled'].includes(x.stage));
 const durations=[];
 for(let i=0;i<timeline.length;i++){
  const cur=timeline[i],next=timeline[i+1];
  const a=new Date(cur.at).getTime();if(!Number.isFinite(a))continue;
  const b=next?new Date(next.at).getTime():(delivered&&end?new Date(end).getTime():now);
  if(!Number.isFinite(b)||b<a)continue;
  const stage=cur.stage;
  if(['delivered','cancelled','rejected','recollection_required'].includes(stage))continue;
  // Use the employee identity saved on the exact stage-transition event.
  // This restores the direct stage-event mapping used by the earlier working report.
  durations.push({stage,minutes:(b-a)/60000,started_at:cur.at,ended_at:next?.at||end||null,employee:cur.employee||null,completed_by:next?.employee||null,employee_id:cur.employee_id||null,completed_by_employee_id:next?.employee_id||null,changed_by:cur.changed_by||null,completed_by_changed_by:next?.changed_by||null});
 }
 const start=reg.created_at||line.created_at||null,endAt=end||null;
 const total=start?Math.max(0,((endAt?new Date(endAt).getTime():now)-new Date(start).getTime())/60000):null;
 const stage=String(line.workflow_stage||line.test_status||'registered').toLowerCase();
 const currentStart=unique.filter(x=>x.stage===stage).at(-1)?.at||unique.at(-1)?.at||start;const currentHold=currentStart?Math.max(0,((endAt?new Date(endAt).getTime():now)-new Date(currentStart).getTime())/60000):null;const longestStage=durations.reduce((best,x)=>!best||x.minutes>best.minutes?x:best,null);const lastEvent=events.at(-1)||null;if(lastEvent&&!lastEvent.employee_name_snapshot&&lastEvent.employee_id)lastEvent.employee_name_snapshot=techopsEmployeeNames.get(Number(lastEvent.employee_id))||null;return {delivered:!!endAt,terminal:['delivered','dispatched','cancelled','rejected','recollection_required'].includes(stage),stage,total,stages:durations,start,end:endAt,currentStart,currentHold,longestStage,lastEvent,events,startEmployee:registeredEmployee};
}
function renderTechopsB2cEndToEndReport(){
 const panel=$('techopsB2cEndToEndReport');if(!panel)return;
 const role=String(profile?.role||'').toLowerCase(),allowed=['admin','management'].includes(role);panel.classList.toggle('hidden',!allowed);if(!allowed)return;
 const branchSelect=$('techopsB2cTatBranch');if(branchSelect&&branchSelect.options.length<=1){branches.forEach(b=>branchSelect.add(new Option(b.branch_name,String(b.id))));}const period=$('techopsB2cTatPeriod')?.value||'today',branch=$('techopsB2cTatBranch')?.value||'all',status=$('techopsB2cTatStatus')?.value||'all',delayFilter=$('techopsB2cTatDelay')?.value||'all',q=String($('techopsB2cTatSearch')?.value||'').trim().toLowerCase(),now=Date.now(),start=period==='all'?0:period==='today'?new Date(new Date().toDateString()).getTime():now-Number(period)*86400000;
 const rows=techopsB2cTests.map(line=>({...line,_timeline:techopsB2cTimeline(line,now)})).filter(line=>{const reg=line.registration||{},when=new Date(reg.created_at||line.created_at||0).getTime(),b=Number(reg.originating_branch_id);const limit=Number(techopsResolveTestLimit(line.test_name_snapshot,line.test_id,line.effective_centre_id).minutes)||0,isLate=limit>0&&Number(line._timeline.total)>limit;return when>=start&&(branch==='all'||b===Number(branch))&&(status==='all'||(status==='delivered'?line._timeline.delivered:!line._timeline.delivered))&&(delayFilter==='all'||(delayFilter==='delayed'&&isLate)||(delayFilter==='delivered_late'&&line._timeline.delivered&&isLate)||(delayFilter==='open_delayed'&&!line._timeline.delivered&&isLate))&&(!q||[reg.registration_no,reg.patient_name,line.test_name_snapshot].filter(Boolean).join(' ').toLowerCase().includes(q));});
 const completed=rows.filter(x=>x._timeline.delivered),open=rows.filter(x=>!x._timeline.delivered),avg=a=>a.length?a.reduce((n,x)=>n+x,0)/a.length:null,totals=completed.map(x=>x._timeline.total).filter(Number.isFinite),overallAvg=avg(totals),within=completed.filter(x=>{const lim=techopsResolveTestLimit(x.test_name_snapshot,x.test_id,x.effective_centre_id).minutes;return lim>0&&x._timeline.total<=lim;}).length,late=completed.length-within;
 const fmt=techopsFmtDuration;const kpis=[['Total tests',rows.length,'In selected period'],['Delivered',completed.length,rows.length?Math.round(completed.length/rows.length*100)+'% completion':'—'],['Avg registration → delivery',fmt(overallAvg),'Delivered tests only'],['Fastest delivery',fmt(totals.length?Math.min(...totals):null),'Best completed test'],['Still in progress',open.length,'Clock continues'],['Delivered late',late,'Against configured test SLA']];
 $('techopsB2cTatKpis').innerHTML=kpis.map(([l,v,n])=>`<article class="b2c-tat-kpi ${l==='Delivered late'?'is-clickable':''}" ${l==='Delivered late'?'role="button" tabindex="0" data-tat-kpi-late="1" title="Click to view delayed delivered tests"':''}><small>${esc(l)}</small><strong>${esc(String(v))}</strong><span>${esc(n)}${l==='Delivered late'?' · Click to view details':''}</span></article>`).join('');
 const stageOrder=['registered','sample_collected','sample_accepted','processing','processing_completed','result_entry','technical_verification','report_ready'];
 const stageRows=stageOrder.map(stage=>{const vals=rows.flatMap(x=>x._timeline.stages.filter(y=>y.stage===stage).map(y=>y.minutes));return {stage,count:vals.length,avg:avg(vals),max:vals.length?Math.max(...vals):null};});
 const maxStage=Math.max(1,...stageRows.map(x=>x.avg||0));$('techopsB2cTatStageChart').innerHTML=stageRows.map(x=>`<div class="b2c-tat-stage-row"><div class="b2c-tat-stage-name"><strong>${esc(techopsStageLabel(x.stage))}</strong><small>${x.count} tests with timestamp data</small></div><div class="b2c-tat-stage-track"><span style="width:${Math.max(0,Math.min(100,(x.avg||0)/maxStage*100))}%"></span></div><b>${fmt(x.avg)}</b></div>`).join('');
 const centres=branches.filter(b=>rows.some(x=>Number(x.registration?.originating_branch_id)===Number(b.id)));$('techopsB2cTatBranchRows').innerHTML=centres.map(b=>{const list=rows.filter(x=>Number(x.registration?.originating_branch_id)===Number(b.id)),done=list.filter(x=>x._timeline.delivered),a=avg(done.map(x=>x._timeline.total).filter(Number.isFinite)),lateCount=done.filter(x=>{const lim=techopsResolveTestLimit(x.test_name_snapshot,x.test_id,x.effective_centre_id).minutes;return lim>0&&x._timeline.total>lim;}).length;return `<tr><td><strong>${esc(b.branch_name)}</strong></td><td>${list.length}</td><td>${done.length}</td><td>${list.length-done.length}</td><td>${fmt(a)}</td><td>${lateCount}</td><td>${list.length?Math.round(done.length/list.length*100)+'%':'—'}</td></tr>`;}).join('')||'<tr><td colspan="7">No B2C tests in this period.</td></tr>';
 const exportRows=rows.map(x=>{const reg=x.registration||{},t=x._timeline,stages=Object.fromEntries(t.stages.map(y=>[y.stage,y.minutes])),limit=Number(techopsResolveTestLimit(x.test_name_snapshot,x.test_id,x.effective_centre_id).minutes)||0,late=limit>0&&Number(t.total)>limit;return [reg.registration_no||'',reg.patient_name||'',branches.find(b=>Number(b.id)===Number(reg.originating_branch_id))?.branch_name||'',branches.find(b=>Number(b.id)===Number(x.effective_centre_id))?.branch_name||'',x.test_name_snapshot||'',techopsStageLabel(t.stage),late?'Delayed':'Within SLA',techopsStageLabel(t.delivered?(t.longestStage?.stage||'delivered'):t.stage),t.currentHold??'',t.stages.find(y=>y.stage==='processing')?.minutes??'',t.lastEvent?.employee_name_snapshot||'',t.start?new Date(t.start).toLocaleString('en-IN'):'',t.end?new Date(t.end).toLocaleString('en-IN'):'',t.total??'',...stageOrder.flatMap(k=>{const y=t.stages.find(z=>z.stage===k);return [y?.minutes??'',y?.employee||'',y?.employee_id||'',y?.completed_by||'',y?.completed_by_employee_id||'',y?.started_at?new Date(y.started_at).toLocaleString('en-IN'):'',y?.ended_at?new Date(y.ended_at).toLocaleString('en-IN'):''];})];});
 techopsB2cTatExportRows=[['Registration','Patient','Origin branch','Processing centre','Test','Current stage','Delay status','Longest/delay stage','Current stage hold minutes','Processing minutes','Last stage handled by','Registered at','Delivered at','Total TAT minutes',...stageOrder.flatMap(k=>{const label=techopsStageLabel(k);return [`${label} duration minutes`,`${label} stage owner`,`${label} owner employee ID`,`${label} advanced by`,`${label} advancing employee ID`,`${label} started at`,`${label} ended at`];})],...exportRows];
 const host=$('techopsB2cTatDetailRows');if(host)host.innerHTML=rows.slice(0,500).map((x,i)=>{const r=x.registration||{},t=x._timeline,branchName=branches.find(b=>Number(b.id)===Number(r.originating_branch_id))?.branch_name||'—',limit=Number(techopsResolveTestLimit(x.test_name_snapshot,x.test_id,x.effective_centre_id).minutes)||0,late=limit>0&&Number(t.total)>limit,delayStage=t.delivered?(t.longestStage?.stage||'delivered'):t.stage,stageHistory=stageOrder.map((stage,si)=>{const y=t.stages.find(z=>z.stage===stage);const stageEnd=y?.ended_at?new Date(y.ended_at).getTime():Date.now();const cumulativeMinutes=t.start&&y?Math.max(0,(stageEnd-new Date(t.start).getTime())/60000):null;const slaState=!y||!limit?'no-sla':cumulativeMinutes>limit?'is-delayed':'is-within';const slaLabel=slaState==='is-delayed'?'SLA exceeded':slaState==='is-within'?'Within SLA':y?'SLA not configured':'No timestamp';return `<article class="b2c-tat-handover-row ${y?'has-data':'no-data'} ${slaState}"><div class="b2c-tat-handover-stage"><span>${String(si+1).padStart(2,'0')}</span><div class="b2c-tat-stage-copy"><div class="b2c-tat-stage-title"><b>${esc(techopsStageLabel(stage))}</b><strong class="b2c-tat-stage-duration">${y?esc(techopsFmtPreciseDuration(y.minutes)):'—'}</strong></div><small>${y?.started_at?new Date(y.started_at).toLocaleTimeString('en-IN'):'No start time'} → ${y?.ended_at?new Date(y.ended_at).toLocaleTimeString('en-IN'):'In progress'}</small><em class="b2c-tat-stage-sla">${slaLabel}</em></div></div><div class="b2c-tat-handover-person"><small>FROM · STAGE OWNER</small><b>${esc(y?.employee||'Employee not captured')}</b><small class="b2c-tat-employee-id">ID: ${esc(y?.employee_id||'—')}</small></div><div class="b2c-tat-handover-arrow" aria-label="recorded transition to">→</div><div class="b2c-tat-handover-person receiver"><small>TO · ADVANCED BY</small><b>${esc(y?.completed_by||'Not captured')}</b><small class="b2c-tat-employee-id">ID: ${esc(y?.completed_by_employee_id||'—')}</small></div></article>`;}).join(''),employeeTimeRows=Object.values(t.stages.reduce((acc,y)=>{const name=y.employee||'Employee not captured',id=y.employee_id||'—',key=`${name}::${id}`;if(!acc[key])acc[key]={name,id,minutes:0,stages:0};acc[key].minutes+=Number(y.minutes)||0;acc[key].stages+=1;return acc;},{})).sort((a,b)=>b.minutes-a.minutes),employeeTimeSummary=employeeTimeRows.length?employeeTimeRows.map(e=>`<div class="b2c-tat-employee-time-row"><strong>${esc(e.name)}</strong><span>ID: ${esc(e.id)}</span><b>${esc(techopsFmtPreciseDuration(e.minutes))}</b><small>${e.stages} stage${e.stages===1?'':'s'} owned</small></div>`).join(''):'<p>No stage-owner time is available.</p>',registrationEvent=techopsB2cRegistrationEvents.get(Number(r.id))||null,registrationAuthId=registrationEvent?.performed_by||r.created_by||null,registrationStaff=registrationEvent?.event_details?.employee_name_snapshot|| (registrationAuthId?techopsAuthEmployeeNames.get(String(registrationAuthId))||'Employee not captured':'Employee not captured'),registrationStaffId=registrationEvent?.event_details?.employee_id|| (registrationAuthId?techopsAuthEmployeeIds.get(String(registrationAuthId))||'—':'—'),registrationHistory=`<div class="b2c-tat-history-row"><b>Registration created</b><span>${registrationEvent?.created_at?new Date(registrationEvent.created_at).toLocaleString('en-IN'):r.created_at?new Date(r.created_at).toLocaleString('en-IN'):'—'}</span><small>Staff: ${esc(registrationStaff)} · Employee ID: ${esc(registrationStaffId)} · ${registrationEvent?'Registration activity recorded':'Registration creator audit not found'}</small></div>`,eventHistory=`<article class="b2c-tat-audit-event-card is-registration"><span class="b2c-tat-audit-dot"></span><div><b>Registration created</b><small>${registrationEvent?.created_at?new Date(registrationEvent.created_at).toLocaleString('en-IN'):r.created_at?new Date(r.created_at).toLocaleString('en-IN'):'Timestamp unavailable'}</small><p><strong>${esc(registrationStaff)}</strong><span>Employee ID: ${esc(registrationStaffId)}</span></p><em>${registrationEvent?'Registration activity recorded':'Registration creator audit not found'}</em></div></article>`+(t.events||[]).map(ev=>`<article class="b2c-tat-audit-event-card"><span class="b2c-tat-audit-dot"></span><div><b>${esc(techopsStageLabel(ev.from_stage||'registered'))} <span class="b2c-tat-arrow">→</span> ${esc(techopsStageLabel(ev.to_stage))}</b><small>${ev.changed_at?new Date(ev.changed_at).toLocaleString('en-IN'):'Timestamp unavailable'}</small><p><strong>${esc(ev.employee_name_snapshot||techopsEmployeeNames.get(Number(ev.employee_id))||techopsAuthEmployeeNames.get(String(ev.changed_by||''))||'Employee not captured')}</strong><span>Employee ID: ${esc(ev.employee_id||techopsAuthEmployeeIds.get(String(ev.changed_by||''))||'—')}</span></p><em>${esc(ev.remarks||'No remarks recorded')}</em></div></article>`).join('');return `<tr class="b2c-tat-main-row"><td><div class="b2c-tat-reg-patient"><strong>${esc(r.registration_no||'—')}</strong><button type="button" class="b2c-tat-patient-link" data-tat-patient="${i}" aria-expanded="false">${esc(r.patient_name||'View patient')}</button></div></td><td><span class="b2c-tat-branch-centre">${esc(branchName)}</span><small class="b2c-tat-centre-sub">Centre: ${esc(branches.find(b=>Number(b.id)===Number(x.effective_centre_id))?.branch_name||'—')}</small></td><td>${esc(x.test_name_snapshot||'—')}</td><td><span class="b2c-tat-stage-pill ${t.delivered?'done':'open'}">${esc(techopsStageLabel(t.stage))}</span></td><td><strong>${techopsFmtPreciseDuration(t.total)}</strong></td><td>${late?`<span class="b2c-tat-delay-pill">DELAYED</span>`:'<span class="b2c-tat-within-pill">Within SLA</span>'}</td><td><strong>${techopsFmtPreciseDuration(t.delivered?(t.longestStage?.minutes??null):t.currentHold)}</strong><small class="b2c-tat-centre-sub">${esc(techopsStageLabel(t.delivered?(t.longestStage?.stage||'delivered'):t.stage))}</small></td><td><button type="button" class="secondary b2c-tat-expand b2c-tat-open-report" data-tat-expand="${i}"><span>↗</span> Open report</button></td></tr><tr class="b2c-tat-expanded-row" data-tat-detail="${i}" hidden><td colspan="8"><div class="b2c-tat-expanded-summary"><div><small>REGISTRATION TO CURRENT / DELIVERY</small><strong>${techopsFmtPreciseDuration(t.total)}</strong></div><div><small>TEST STATUS</small><strong>${esc(techopsStageLabel(t.stage))}</strong></div><div><small>${late?'SLA RESULT':'CURRENT HOLD / LONGEST HOLD'}</small><strong class="${late?'is-late':''}">${late?'Delayed':techopsFmtPreciseDuration(t.delivered?(t.longestStage?.minutes??null):t.currentHold)}</strong><small class="b2c-tat-longest-stage">${esc(techopsStageLabel(t.delivered?(t.longestStage?.stage||'delivered'):t.stage))}</small></div><div><small>PROCESSING TIME</small><strong>${techopsFmtPreciseDuration(t.stages.find(y=>y.stage==='processing')?.minutes??null)}</strong></div></div><div class="b2c-tat-expanded-grid"><section class="b2c-tat-stage-panel"><div class="b2c-tat-panel-heading"><span>01</span><div><h4>Sample handover journey</h4><p>Who owned each stage, who advanced it, and how long it remained there.</p></div></div><div class="b2c-tat-handover-legend"><span>Stage owner</span><span>→</span><span>Next-stage action</span><span class="muted">Missing timestamps or staff are shown explicitly.</span></div><div class="b2c-tat-stage-event-list">${stageHistory}</div></section><section class="b2c-tat-audit-panel"><div class="b2c-tat-panel-heading"><span>02</span><div><h4>Employee activity timeline</h4><p>Passkey-verified actions in chronological order.</p></div></div><details class="b2c-tat-audit-details"><summary>View full activity log <span>${(t.events||[]).length+1} recorded activities</span></summary><div class="b2c-tat-audit-list">${eventHistory||'<p>No employee transition records available for this test.</p>'}</div></details></section></div><section class="b2c-tat-employee-time-panel"><div class="b2c-tat-panel-heading"><span>03</span><div><h4>Employee stage-time contribution</h4><p>Sum of recorded stage durations attributed to each stage owner.</p></div></div><div class="b2c-tat-employee-time-list">${employeeTimeSummary}</div><small class="b2c-tat-data-note">This is stage-owner elapsed time, not active work time or proof of physical sample custody.</small></section></td></tr>`;}).join('')||'<tr><td colspan="8">No matching B2C test records.</td></tr>';
 const count=$('techopsB2cTatResultCount');if(count)count.textContent=`Showing ${Math.min(rows.length,500)} of ${rows.length} test records`;
}
function exportTechopsB2cTat(){if(!techopsB2cTatExportRows.length)return;const csvCell=v=>'"'+String(v??'').replace(/"/g,'""')+'"',csv='\uFEFF'+techopsB2cTatExportRows.map(r=>r.map(csvCell).join(',')).join('\r\n'),blob=new Blob([csv],{type:'text/csv;charset=utf-8;'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=`B2C_End_to_End_TAT_${new Date().toISOString().slice(0,10)}.csv`;document.body.appendChild(a);a.click();a.remove();URL.revokeObjectURL(url);}

function renderTechopsManagementReport(){
 const role=String(profile?.role||'').toLowerCase(),wrap=$('techopsManagementReport');
 if(wrap)wrap.classList.toggle('hidden',!['admin','management','technical_head'].includes(role));
 if(!wrap||!['admin','management','technical_head'].includes(role))return;
 const period=$('techopsReportPeriod')?.value||'7',now=Date.now(),dayMs=86400000;
 const start=period==='all'?0:period==='today'?new Date(new Date().toDateString()).getTime():now-Number(period)*dayMs;
 const rows=techopsSamples.filter(r=>{const t=new Date(r.lab_received_at||r.request_date||0).getTime();return t>=start;});
 const accepted=rows.filter(r=>r.status==='accepted'),done=accepted.filter(r=>(r.technical_status||'received')==='dispatched');
 const pending=accepted.filter(r=>(r.technical_status||'received')!=='dispatched');
 const mins=(a,b)=>a&&b?Math.max(0,(new Date(b)-new Date(a))/60000):null;
 const avg=a=>{const v=a.filter(x=>x!=null&&Number.isFinite(x));return v.length?v.reduce((x,y)=>x+y,0)/v.length:null;};
 const transit=accepted.map(r=>mins(r.collected_at,r.lab_received_at));
 const lab=accepted.map(r=>mins(r.lab_received_at,r.dispatched_at));
 const total=accepted.map(r=>mins(r.collected_at,r.dispatched_at));
 const currentOverdue=pending.filter(techopsIsOverdue);
 const historicalDelayed=done.filter(techopsIsOverdue);
 const kpis=[['Samples received',accepted.length],['Pending at lab',pending.length],['Reports dispatched',done.length],['Avg transit TAT',techopsFmtDuration(avg(transit))],['Avg lab TAT',techopsFmtDuration(avg(lab))],['Avg total TAT',techopsFmtDuration(avg(total))],['Currently overdue',currentOverdue.length],['Historically delayed',historicalDelayed.length]];
 $('techopsReportKpis').innerHTML=kpis.map(([l,v])=>`<article><small>${l}</small><strong>${typeof v==='number'?v.toLocaleString('en-IN'):v}</strong></article>`).join('');
 const centres=branches.filter(b=>[1,2,3].includes(Number(b.id)));
 $('techopsReportCentreRows').innerHTML=centres.map(b=>{
  const list=accepted.filter(r=>Number(r.processing_centre_id)===Number(b.id)),open=list.filter(r=>(r.technical_status||'received')!=='dispatched'),closed=list.filter(r=>(r.technical_status||'received')==='dispatched');
  const t=list.map(r=>mins(r.collected_at,r.lab_received_at)),l=list.map(r=>mins(r.lab_received_at,r.dispatched_at)),all=list.map(r=>mins(r.collected_at,r.dispatched_at));
  const liveLate=open.filter(techopsIsOverdue).length,historyLate=closed.filter(techopsIsOverdue).length;
  return `<tr><td><strong>${esc(b.branch_name)}</strong></td><td>${list.length}</td><td>${open.length}</td><td>${closed.length}</td><td>${techopsFmtDuration(avg(t))}</td><td>${techopsFmtDuration(avg(l))}</td><td>${techopsFmtDuration(avg(all))}</td><td>${liveLate?`<span class="techops-alert">${liveLate}</span>`:'0'}</td><td>${historyLate}</td></tr>`;
 }).join('')||'<tr><td colspan="9">No records in this period.</td></tr>';
 const byDay=new Map();accepted.forEach(r=>{if(!r.lab_received_at)return;const key=new Date(r.lab_received_at).toLocaleDateString('en-CA');if(!byDay.has(key))byDay.set(key,{received:0,processing:0,completed:0,dispatched:0,open:0});const x=byDay.get(key);x.received++;const st=r.technical_status||'received';if(st==='processing')x.processing++;if(st==='completed')x.completed++;if(st==='dispatched')x.dispatched++;else x.open++;});
 const daily=[...byDay.entries()].sort((a,b)=>b[0].localeCompare(a[0])).slice(0,14);
 $('techopsReportDailyRows').innerHTML=daily.map(([d,x])=>`<tr><td>${esc(d)}</td><td>${x.received}</td><td>${x.processing}</td><td>${x.completed}</td><td>${x.dispatched}</td><td>${x.open}</td></tr>`).join('')||'<tr><td colspan="6">No lab receipt records in this period.</td></tr>';
 // Daily technical productivity by processing centre for the selected period.
 const productivityHost=$('techopsReportProductivityRows');
 if(productivityHost){productivityHost.innerHTML=centres.map(b=>{const list=accepted.filter(r=>Number(r.processing_centre_id)===Number(b.id));const received=list.length,processing=list.filter(r=>(r.technical_status||'received')==='processing').length,completed=list.filter(r=>['completed','dispatched'].includes(r.technical_status||'received')).length,dispatched=list.filter(r=>(r.technical_status||'received')==='dispatched').length,open=list.filter(r=>(r.technical_status||'received')!=='dispatched').length;return `<tr><td><strong>${esc(b.branch_name)}</strong></td><td>${received}</td><td>${processing}</td><td>${completed}</td><td>${dispatched}</td><td>${open}</td></tr>`;}).join('')||'<tr><td colspan="6">No productivity records for this period.</td></tr>';}
 // Pending ageing by processing centre. Counts are drill-down controls.
 const ageingHost=$('techopsReportAgeingRows');
 if(ageingHost){ageingHost.innerHTML=centres.map(b=>{const list=pending.filter(r=>Number(r.processing_centre_id)===Number(b.id));const buckets=[0,0,0,0];list.forEach(r=>{const age=mins(r.lab_received_at,new Date())??0;if(age<120)buckets[0]++;else if(age<360)buckets[1]++;else if(age<1440)buckets[2]++;else buckets[3]++;});return `<tr><td><strong>${esc(b.branch_name)}</strong></td>${buckets.map((n,i)=>`<td><button type="button" class="techops-drill-count" data-age-centre="${Number(b.id)}" data-age-bucket="${i}" ${n?'':'disabled'}>${n}</button></td>`).join('')}<td><strong>${list.length}</strong></td></tr>`;}).join('')||'<tr><td colspan="6">No pending samples in this period.</td></tr>';}
 // Test-wise performance uses each test-line's own milestones; older records fall back to sample milestones.
 const testStats=new Map();
 accepted.forEach(r=>{const lines=techopsTestLinesByRequest.get(Number(r.id))||[];const names=techopsTestsByRequest.get(Number(r.id))||[];const sourceLines=lines.length?lines:names.map(name=>({test_name_snapshot:name,test_id:null,technical_status:r.technical_status,lab_received_at:r.lab_received_at,dispatched_at:r.dispatched_at}));sourceLines.forEach(line=>{const name=String(line.test_name_snapshot||'').trim();if(!name)return;if(!testStats.has(name))testStats.set(name,{samples:0,within:0,delayed:0,openLate:0,labMins:[],breachMins:[],best:[]});const x=testStats.get(name);x.samples++;const isOpen=(line.technical_status||r.technical_status||'received')!=='dispatched';const startAt=line.processing_started_at||line.lab_received_at||r.lab_received_at,endAt=line.dispatched_at||r.dispatched_at;const startMs=startAt?new Date(startAt).getTime():null,endMs=endAt?new Date(endAt).getTime():Date.now();const duration=startMs?Math.max(0,(endMs-startMs)/60000):null;const limit=Number(techopsResolveTestLimit(name,line.test_id,r.processing_centre_id).minutes);const late=duration!=null&&limit>0&&duration>limit;if(duration!=null&&!isOpen){x.labMins.push(duration);x.best.push(duration);}if(late&&duration!=null)x.breachMins.push(duration-limit);if(isOpen){if(late)x.openLate++;}else if(late)x.delayed++;else if(duration!=null)x.within++;});});
 // Add B2C test lines to the same test-wise performance roll-up.
 techopsB2cTests.forEach(line=>{const reg=line.registration||{},registeredAt=reg.created_at||reg.sample_accepted_at;if(registeredAt&&new Date(registeredAt).getTime()<start)return;const name=String(line.test_name_snapshot||'').trim();if(!name)return;if(!testStats.has(name))testStats.set(name,{samples:0,within:0,delayed:0,openLate:0,labMins:[],breachMins:[],best:[]});const x=testStats.get(name);x.samples++;const stage=String(line.workflow_stage||line.test_status||'').toLowerCase(),isOpen=!['delivered','dispatched','cancelled'].includes(stage);const startAt=line.processing_started_at||line.lab_received_at||reg.sample_accepted_at||reg.created_at,endAt=line.delivered_at||line.result_dispatched_at;const startMs=startAt?new Date(startAt).getTime():null,endMs=endAt?new Date(endAt).getTime():Date.now();const duration=startMs?Math.max(0,(endMs-startMs)/60000):null;const limit=Number(techopsResolveTestLimit(name,line.test_id,line.effective_centre_id).minutes);const late=duration!=null&&limit>0&&duration>limit;if(duration!=null&&!isOpen){x.labMins.push(duration);x.best.push(duration);}if(late&&duration!=null)x.breachMins.push(duration-limit);if(isOpen){if(late)x.openLate++;}else if(late)x.delayed++;else if(duration!=null)x.within++;});
 const testHost=$('techopsReportTestRows');if(testHost){const sorted=[...testStats.entries()].sort((a,b)=>b[1].samples-a[1].samples||a[0].localeCompare(b[0]));testHost.innerHTML=sorted.map(([name,x])=>{const closed=x.within+x.delayed,rate=closed?Math.round(x.within/closed*100):null,average=x.labMins.length?x.labMins.reduce((a,b)=>a+b,0)/x.labMins.length:null,breach=x.breachMins.length?x.breachMins.reduce((a,b)=>a+b,0)/x.breachMins.length:null,best=x.best.length?Math.min(...x.best):null;return `<tr><td><strong>${esc(name)}</strong></td><td>${x.samples}</td><td>${x.within}</td><td>${x.delayed}</td><td>${x.openLate}</td><td>${rate==null?'—':rate+'%'}</td><td>${techopsFmtDuration(average)}</td><td>${techopsFmtDuration(best)}</td><td>${techopsFmtDuration(breach)}</td></tr>`;}).join('')||'<tr><td colspan="9">No test-level records in this period.</td></tr>';}
 const attention=[...currentOverdue].sort((a,b)=>new Date(a.lab_received_at||0)-new Date(b.lab_received_at||0)).slice(0,50);
 const host=$('techopsCriticalRows');if(host)host.innerHTML=attention.map(r=>{const b=branches.find(x=>Number(x.id)===Number(r.sender_branch_id)),c=branches.find(x=>Number(x.id)===Number(r.processing_centre_id)),age=mins(r.lab_received_at,new Date());return `<tr><td>${esc(r.request_no||('#'+r.id))}</td><td>${esc(r.patient_name||'')}</td><td>${esc(b?.branch_name||'—')}</td><td>${esc(c?.branch_name||'—')}</td><td>${esc(techopsStatusLabel(r.technical_status||'received'))}</td><td>${techopsFmtDuration(age)}</td><td>${techopsFmtDuration(Math.max(0,age-techopsLabLimit(r)))}</td></tr>`;}).join('')||'<tr><td colspan="7">No currently overdue samples.</td></tr>';
}
function applyTechopsTestSlaFilters(){const host=$('techopsTestSlaRows');if(!host)return;const q=String($('techopsTestSlaSearch')?.value||'').trim().toLowerCase(),cat=$('techopsTestSlaCategory')?.value||'all';let visible=0;host.querySelectorAll('tr[data-test-name]').forEach(row=>{const matchName=row.dataset.testName.includes(q),matchCat=cat==='all'||(cat==='special'&&row.dataset.testSpecial==='1')||(cat==='routine'&&row.dataset.testSpecial!=='1')||(cat==='custom'&&row.dataset.testCustom==='1');row.hidden=!(matchName&&matchCat);if(!row.hidden)visible++;});const total=host.querySelectorAll('tr[data-test-name]').length;const count=$('techopsTestSlaCount');if(count)count.textContent=`Showing ${visible} of ${total} tests`;}
function renderTechopsTestSlaRows(){const host=$('techopsTestSlaRows');if(!host)return;const names=[...new Set([...techopsTestCatalog.map(x=>String(x.test_name||'').trim()),...[...techopsTestsByRequest.values()].flat().map(x=>String(x).trim())].filter(Boolean))].sort((a,b)=>a.localeCompare(b));const testIdByName=new Map(techopsTestCatalog.map(x=>[String(x.test_name||'').trim().toLowerCase(),Number(x.id)]));const special=new Set((techopsSla.special_test_names||[]).map(x=>String(x).trim().toLowerCase()));host.innerHTML=names.map((name,i)=>{const key=name.toLowerCase(),value=Number(techopsSla.test_sla_minutes?.[key]||0),isSpecial=special.has(key),custom=value>0;const testId=testIdByName.get(key),historyRows=[...techopsTatHistory.entries()].filter(([k])=>testId&&Number(k.split(':')[1])===testId).map(([,v])=>v),historyCount=historyRows.reduce((n,v)=>n+v.count,0),historyAverage=historyCount?historyRows.reduce((n,v)=>n+v.average_minutes*v.count,0)/historyCount:null,historyBest=historyRows.length?Math.min(...historyRows.map(v=>v.best_minutes)):null;return `<tr data-test-name="${esc(key)}" data-test-special="${isSpecial?'1':'0'}" data-test-custom="${custom?'1':'0'}"><td><strong>${esc(name)}</strong></td><td><select data-test-sla-category="${i}" aria-label="${esc(name)} category"><option value="routine" ${isSpecial?'':'selected'}>Routine</option><option value="special" ${isSpecial?'selected':''}>Special</option></select><small class="techops-test-sla-category">${custom?'Individual SLA override':historyCount?'Auto historical average':isSpecial?'Special default':'Routine default'}</small></td><td>${historyCount?`${techopsFmtDuration(historyAverage)} avg<br><small>${techopsFmtDuration(historyBest)} best · ${historyCount} completed</small>`:'—'}</td><td><input type="number" min="0" max="999" value="${Math.floor(value/60)}" data-test-sla-hours="${i}" aria-label="${esc(name)} SLA hours"></td><td><input type="number" min="0" max="59" value="${value%60}" data-test-sla-minutes="${i}" aria-label="${esc(name)} SLA minutes"></td><td><button type="button" class="secondary" data-test-sla-clear="${i}">Use default</button></td></tr>`;}).join('')||'<tr><td colspan="6">No active tests found in the test catalogue.</td></tr>';host.dataset.names=JSON.stringify(names);applyTechopsTestSlaFilters();}


async function loadTechnicalOperations({includeLegacy=false}={}){if(!db||!profile)return;const techRole=String(profile.role||'').toLowerCase();const isBranchStaff=techRole==='branch_staff';const canViewEmployeeAudit=['admin','management'].includes(techRole);$('techopsEmployeeAuditPanel')?.classList.toggle('hidden',!canViewEmployeeAudit);const tatPanel=$('techopsB2cEndToEndReport');if(tatPanel)tatPanel.classList.toggle('hidden',!['admin','management'].includes(techRole));const isTechCentreStaff=isBranchStaff&&b2bCentres.includes(Number(profile.branch_id));const canManageLabStages=['admin','management','technical_head'].includes(techRole)||isBranchStaff;const canVerifyB2c=['admin','management','technical_head'].includes(techRole)||isBranchStaff;$('b2cPriceMasterPanel')?.classList.toggle('hidden',isBranchStaff);$('techopsSlaSettings')?.classList.toggle('hidden',!['admin','management'].includes(techRole));$('techopsManagementReport')?.classList.toggle('hidden',isBranchStaff);$('techopsQcPanel')?.classList.toggle('hidden',isBranchStaff&&!isTechCentreStaff);$('techopsCentrePerformancePanel')?.classList.toggle('hidden',isBranchStaff);if(!['admin','management','technical_head','branch_staff'].includes(techRole))return;const msgEl=$('techopsGlobalMessage');if(msgEl)msgEl.textContent='Loading technical operations…';try{
 const techToday=new Date();techToday.setHours(0,0,0,0);const techTodayKey=`${techToday.getFullYear()}-${String(techToday.getMonth()+1).padStart(2,'0')}-${String(techToday.getDate()).padStart(2,'0')}`;const branchWorklistPaging=isBranchStaff;const worklistFilter=$('techopsStatusFilter')?.value||'open';if(includeLegacy){let requestQuery=db.from('b2b_sample_requests').select('id,request_no,request_date,sender_branch_id,processing_centre_id,patient_name,status,technical_status,lab_received_at,processing_started_at,completed_at,dispatched_at,collected_at,transit_started_at',branchWorklistPaging?{count:'exact'}:{}).eq('status','accepted').order('created_at',{ascending:false});if(worklistFilter==='open'){requestQuery=requestQuery.or(`request_date.gte.${techTodayKey},technical_status.in.(received,processing,completed),technical_status.is.null`).or('technical_status.is.null,technical_status.neq.dispatched');}else if(worklistFilter==='overdue'){requestQuery=requestQuery.or(`request_date.gte.${techTodayKey},technical_status.in.(received,processing,completed),technical_status.is.null`);}if(isTechCentreStaff)requestQuery=requestQuery.eq('processing_centre_id',Number(profile.branch_id));else if(isBranchStaff)requestQuery=requestQuery.eq('sender_branch_id',Number(profile.branch_id));if(branchWorklistPaging){const pageFrom=(Math.max(1,techopsWorklistPage)-1)*techopsWorklistPageSize;requestQuery=requestQuery.range(pageFrom,pageFrom+techopsWorklistPageSize-1);}else requestQuery=requestQuery.limit(1500);const {data:rows,error,count}=await requestQuery;if(error)throw error;techopsSamples=rows||[];techopsWorklistTotalCount=branchWorklistPaging?Number(count||0):techopsSamples.length;}else{techopsSamples=[];techopsWorklistTotalCount=0;}
 // Fetch the test-line snapshots for the visible requests so the technical team can identify work without opening B2B records.
 const {data:catalog,error:catalogError}=await db.from('b2b_tests').select('id,test_name').eq('active',true).order('test_name');if(catalogError)throw catalogError;techopsTestCatalog=catalog||[];techopsTestsByRequest=new Map();techopsTestLinesByRequest=new Map();const techRequestIds=techopsSamples.map(r=>Number(r.id)).filter(Number.isFinite);for(let i=0;i<techRequestIds.length;i+=300){const idBatch=techRequestIds.slice(i,i+300);const {data:testLines,error:testError}=await db.from('b2b_sample_request_tests').select('request_id,test_id,test_name_snapshot,technical_status,lab_received_at,processing_started_at,dispatched_at').in('request_id',idBatch);if(testError)throw testError;(testLines||[]).forEach(line=>{const key=Number(line.request_id);if(!techopsTestsByRequest.has(key))techopsTestsByRequest.set(key,[]);if(line.test_name_snapshot)techopsTestsByRequest.get(key).push(line.test_name_snapshot);if(!techopsTestLinesByRequest.has(key))techopsTestLinesByRequest.set(key,[]);techopsTestLinesByRequest.get(key).push(line);});}
 // Centre-specific completed-test history drives automatic SLA when no manual test limit exists.
 techopsTatHistory=new Map();const centreIds=[1,2,3];
 if(centreIds.length){
  const tatPageSize=1000;
  for(let offset=0;;offset+=tatPageSize){
   const {data:summary,error:historyError}=await db.rpc('get_techops_tat_summary',{p_centre_ids:centreIds}).range(offset,offset+tatPageSize-1);
   if(historyError)throw historyError;
   const page=summary||[];
   for(const row of page){
    const count=Number(row.observation_count),average=Number(row.average_tat_minutes),best=Number(row.best_tat_minutes);
    if(!Number.isSafeInteger(count)||count<=0||row.average_tat_minutes==null||row.best_tat_minutes==null||!Number.isFinite(average)||average<=0||!Number.isFinite(best)||best<0)continue;
    const key=techopsTestHistoryKey(row.test_id,row.processing_centre_id);
    if(techopsTatHistory.has(key))throw new Error('Duplicate technical TAT summary key: '+key);
    techopsTatHistory.set(key,{count,average_minutes:average,best_minutes:best});
   }
   if(page.length<tatPageSize)break;
  }
 }
 // B2C tests use their own test-line milestones and the same test/centre TAT history.
 const b2cLines=[];const b2cLinePageSize=1000;const b2cPeriod=$('techopsB2cTatPeriod')?.value||'today';const b2cNow=new Date();const b2cStart=new Date(b2cNow);if(b2cPeriod==='today')b2cStart.setHours(0,0,0,0);else if(b2cPeriod==='7')b2cStart.setDate(b2cStart.getDate()-7);else if(b2cPeriod==='30')b2cStart.setDate(b2cStart.getDate()-30);else if(b2cPeriod==='month')b2cStart.setDate(1);else if(b2cPeriod==='lastmonth'){b2cStart.setDate(1);b2cStart.setMonth(b2cStart.getMonth()-1);}else if(b2cPeriod==='all')b2cStart.setFullYear(2000,0,1);const b2cStartIso=b2cStart.toISOString();for(let b2cOffset=0;;b2cOffset+=b2cLinePageSize){const {data:b2cPage,error:b2cLineError}=await db.from('b2c_registration_tests').select('id,registration_id,test_id,test_name_snapshot,routing_type,b2b_request_id,external_provider,external_expected_tat_hours,external_sent_at,external_result_received_at,processing_centre_id,test_status,workflow_stage,workflow_updated_at,technical_verified_at,report_ready_at,delivered_at,lab_received_at,processing_started_at,completed_at,result_dispatched_at,tat_minutes,created_at').or(`created_at.gte.${b2cStartIso},workflow_stage.not.in.(delivered,cancelled,rejected),test_status.not.in.(delivered,cancelled,rejected)`).order('created_at',{ascending:false}).order('id',{ascending:false}).range(b2cOffset,b2cOffset+b2cLinePageSize-1);if(b2cLineError)throw b2cLineError;const page=b2cPage||[];b2cLines.push(...page);if(page.length<b2cLinePageSize)break;}const b2cRegIds=[...new Set((b2cLines||[]).map(x=>Number(x.registration_id)).filter(Boolean))];techopsB2cRegistrations=new Map();for(let i=0;i<b2cRegIds.length;i+=300){const ids=b2cRegIds.slice(i,i+300);const {data:regs,error:regError}=await db.from('b2c_registrations').select('id,patient_name,registration_no,originating_branch_id,sample_accepted_at,created_at,created_by').in('id',ids);if(regError)throw regError;(regs||[]).forEach(r=>techopsB2cRegistrations.set(Number(r.id),r));}techopsB2cTests=(b2cLines||[]).filter(line=>{const reg=techopsB2cRegistrations.get(Number(line.registration_id));const centre=Number(line.processing_centre_id||reg?.originating_branch_id);return reg&&(isBranchStaff?Number(reg.originating_branch_id)===Number(profile.branch_id):true)&&(!isTechCentreStaff||centre===Number(profile.branch_id));}).map(line=>({...line,registration:techopsB2cRegistrations.get(Number(line.registration_id)),effective_centre_id:Number(line.processing_centre_id||techopsB2cRegistrations.get(Number(line.registration_id))?.originating_branch_id)}));
 // Internal outsourced stages are read from the authoritative B2B lifecycle, not copied into B2C stage events.
 const internalOutsourceMap=new Map();const internalLineIds=techopsB2cTests.filter(x=>x.routing_type==='outsource'&&!x.external_provider&&x.b2b_request_id).map(x=>Number(x.id));for(let i=0;i<internalLineIds.length;i+=300){const batch=internalLineIds.slice(i,i+300);const {data:trackRows,error:trackError}=await db.from('b2c_internal_outsource_tracking').select('b2c_test_line_id,request_no,lifecycle_stage,technical_status,collected_at,transit_started_at,lab_received_at,processing_started_at,completed_at,dispatched_at,event_type,event_at,changed_by,employee_id,employee_name,notes').in('b2c_test_line_id',batch).order('event_at',{ascending:true});if(trackError)throw trackError;(trackRows||[]).forEach(x=>{const id=Number(x.b2c_test_line_id);if(!internalOutsourceMap.has(id))internalOutsourceMap.set(id,{events:[],latest:x});const item=internalOutsourceMap.get(id);if(x.event_at)item.events.push(x);item.latest=x;});}techopsB2cTests.forEach(x=>{if(internalOutsourceMap.has(Number(x.id)))x.internal_outsource=internalOutsourceMap.get(Number(x.id));});
 // Historical B2C accountability is restricted to authorised management report viewers.
 techopsB2cStageEvents=new Map();techopsEmployeeNames=new Map();techopsAuthEmployeeNames=new Map();techopsAuthEmployeeIds=new Map();techopsB2cRegistrationEvents=new Map();
 const canLoadB2cAccountability=['admin','management'].includes(techRole);
 if(canLoadB2cAccountability){
 // Exact per-test stage transitions power the management hold-time report.
  const {data:employeeDirectory,error:employeeDirectoryError}=await db.from('employee_directory').select('id,full_name,auth_user_id').limit(3000);if(employeeDirectoryError)console.warn('Could not load employee name lookup for B2C accountability:',employeeDirectoryError.message);(employeeDirectory||[]).forEach(emp=>{techopsEmployeeNames.set(Number(emp.id),emp.full_name);if(emp.auth_user_id){techopsAuthEmployeeNames.set(String(emp.auth_user_id),emp.full_name);techopsAuthEmployeeIds.set(String(emp.auth_user_id),Number(emp.id));}});const b2cLineIds=techopsB2cTests.map(x=>Number(x.id)).filter(Boolean);for(let i=0;i<b2cLineIds.length;i+=300){const ids=b2cLineIds.slice(i,i+300);const eventPageSize=1000;for(let eventOffset=0;;eventOffset+=eventPageSize){const {data:evs,error:evError}=await db.from('b2c_test_stage_events').select('id,test_line_id,from_stage,to_stage,changed_at,employee_id,employee_name_snapshot,changed_by,remarks').in('test_line_id',ids).order('changed_at',{ascending:true}).order('id',{ascending:true}).range(eventOffset,eventOffset+eventPageSize-1);if(evError)throw evError;const page=evs||[];page.forEach(ev=>{ev.employee_name_snapshot=ev.employee_name_snapshot||techopsEmployeeNames.get(Number(ev.employee_id))||techopsAuthEmployeeNames.get(String(ev.changed_by||''))||null;const id=Number(ev.test_line_id);if(!techopsB2cStageEvents.has(id))techopsB2cStageEvents.set(id,[]);techopsB2cStageEvents.get(id).push(ev);});if(page.length<eventPageSize)break;}}
 console.info('[B2C accountability] Stage events loaded:',{testLines:b2cLineIds.length,stageEventRows:[...techopsB2cStageEvents.values()].reduce((n,a)=>n+a.length,0),eventsWithEmployee:[...techopsB2cStageEvents.values()].flat().filter(e=>e.employee_name_snapshot||e.employee_id).length});
 // Merge internal B2B lifecycle milestones into the journey report as read-only source events.
 techopsB2cTests.filter(x=>x.internal_outsource).forEach(line=>{const id=Number(line.id),mirror=line.internal_outsource;const merged=techopsB2cStageEvents.get(id)||[];const add=(stage,at,ev={})=>{if(!at||merged.some(x=>x.to_stage===stage&&Math.abs(new Date(x.changed_at)-new Date(at))<5000))return;merged.push({test_line_id:id,from_stage:'internal_outsource',to_stage:stage,changed_at:at,changed_by:ev.changed_by||null,employee_id:ev.employee_id||null,employee_name_snapshot:ev.employee_name||null,remarks:ev.notes||null,_source:'b2b_lifecycle'});};const meta=mirror.latest||{};add('sample_accepted',meta.lab_received_at);const stageMap={assigned:'collection_assigned',collected:'sample_collected',processing:'processing',completed:'processing_completed',dispatched:'internal_outsource_dispatched'};mirror.events.forEach(ev=>add(stageMap[ev.event_type]||ev.event_type,ev.event_at,ev));add('internal_outsource_dispatched',meta.dispatched_at);merged.sort((a,b)=>new Date(a.changed_at)-new Date(b.changed_at));techopsB2cStageEvents.set(id,merged);});
 const b2cRegistrationIds=[...new Set(techopsB2cTests.map(x=>Number(x.registration_id)).filter(Boolean))];for(let i=0;i<b2cRegistrationIds.length;i+=300){const ids=b2cRegistrationIds.slice(i,i+300);const {data:activityEvents,error:activityError}=await db.from('b2c_activity_events').select('registration_id,event_type,created_at,performed_by,event_details').in('registration_id',ids).eq('event_type','registration_created').order('created_at',{ascending:true});if(activityError){console.warn('Could not load registration creator audit for B2C accountability:',activityError.message);continue;}(activityEvents||[]).forEach(ev=>{const id=Number(ev.registration_id);if(!techopsB2cRegistrationEvents.has(id))techopsB2cRegistrationEvents.set(id,ev);});}
 } else { console.info('[B2C accountability] Historical stage and employee audit queries skipped for this role.'); }
 if(!isBranchStaff||isTechCentreStaff)await loadTechopsSla();renderTechopsTestSlaRows();
 const nowMs=Date.now(),fmtDate=v=>v?new Date(v).toLocaleString('en-IN',{dateStyle:'short',timeStyle:'short'}):'—';
 const elapsed=(r)=>{const start=r.lab_received_at?new Date(r.lab_received_at).getTime():null,end=r.dispatched_at?new Date(r.dispatched_at).getTime():nowMs;return start?Math.max(0,(end-start)/60000):null;};
 const statusOf=r=>r.technical_status|| (r.status==='accepted'?'received':r.status==='rejected'?'rejected':'received');
 const active=techopsSamples.filter(r=>r.status==='accepted'),open=active.filter(r=>statusOf(r)!=='dispatched'),overdue=active.filter(r=>statusOf(r)!=='dispatched'&&techopsIsOverdue(r));
 const counts={received:active.filter(r=>statusOf(r)==='received').length,processing:active.filter(r=>statusOf(r)==='processing').length,completed:active.filter(r=>statusOf(r)==='completed').length,dispatched:active.filter(r=>statusOf(r)==='dispatched').length};
 if(includeLegacy){$('techopsKpis').innerHTML=[['Samples received',counts.received],['In process',counts.processing],['Completed',counts.completed],['Dispatched',counts.dispatched],['Delayed / overdue',overdue.length]].map(([l,v])=>`<article><small>${l}</small><strong>${Number(v).toLocaleString('en-IN')}</strong></article>`).join('');}
 if(includeLegacy){const centres=branches.filter(b=>[1,2,3].includes(Number(b.id)));$('techopsCentreRows').innerHTML=centres.map(b=>{const list=active.filter(r=>Number(r.processing_centre_id)===Number(b.id)),done=list.filter(r=>r.dispatched_at),dur=done.map(r=>(new Date(r.dispatched_at)-new Date(r.lab_received_at))/60000).filter(Number.isFinite),late=list.filter(r=>(r.technical_status||'received')!=='dispatched'&&techopsIsOverdue(r)).length;return `<tr><td><strong>${esc(b.branch_name)}</strong></td><td>${list.filter(r=>statusOf(r)==='received').length}</td><td>${list.filter(r=>statusOf(r)==='processing').length}</td><td>${list.filter(r=>statusOf(r)==='completed').length}</td><td>${done.length}</td><td>${dur.length?techopsFmtDuration(dur.reduce((x,y)=>x+y,0)/dur.length):'—'}</td><td>${late?`<span class="techops-alert">${late}</span>`:'0'}</td></tr>`;}).join('')||'<tr><td colspan="7">No processing centres found.</td></tr>';}
 if(includeLegacy){const filter=$('techopsStatusFilter')?.value||'open';const filtered=active.filter(r=>filter==='all'||(filter==='overdue'?overdue.includes(r):statusOf(r)!=='dispatched'));const pageCount=Math.max(1,Math.ceil((isBranchStaff?techopsWorklistTotalCount:filtered.length)/techopsWorklistPageSize));techopsWorklistPage=Math.min(techopsWorklistPage,pageCount);const pageStart=(techopsWorklistPage-1)*techopsWorklistPageSize;const visible=isBranchStaff?filtered:filtered.slice(pageStart,pageStart+techopsWorklistPageSize);$('techopsSampleRows').innerHTML=visible.map(r=>{const st=statusOf(r),b=branches.find(x=>Number(x.id)===Number(r.sender_branch_id)),c=branches.find(x=>Number(x.id)===Number(r.processing_centre_id)),mins=elapsed(r),late=st!=='dispatched'&&techopsIsOverdue(r),testNames=techopsTestsByRequest.get(Number(r.id))||[];return `<tr><td>${esc(r.request_no||('#'+r.id))}</td><td>${esc(r.patient_name)}</td><td class="techops-test-names">${testNames.length?testNames.map(esc).join('<span class="techops-test-separator"> · </span>'):'<span class="techops-muted">Test details unavailable</span>'}</td><td>${esc(b?.branch_name||'—')}</td><td>${esc(c?.branch_name||'—')}</td><td>${fmtDate(r.lab_received_at)}</td><td><span class="techops-status ${esc(st)}">${esc(techopsStatusLabel(st))}</span></td><td>${mins==null?'Not started':techopsFmtDuration(mins)}${late?' <span class="techops-alert">Overdue</span>':''}</td><td>${canManageLabStages?(st==='received'?`<button type="button" data-tech-stage="processing" data-tech-id="${r.id}">Start</button>`:st==='processing'?`<button type="button" data-tech-stage="completed" data-tech-id="${r.id}">Complete</button>`:st==='completed'?`<button type="button" data-tech-stage="dispatched" data-tech-id="${r.id}">Dispatch</button>`:'—'):'Branch tracking only'}</td></tr>`;}).join('')||'<tr><td colspan="9">No samples match this filter.</td></tr>';const pager=$('techopsWorklistPager');if(pager){const total=isBranchStaff?techopsWorklistTotalCount:filtered.length;const shown=visible.length;const scope=isBranchStaff?'page-local filtered rows; total before client overdue filtering':'loaded dataset only (not global)';pager.innerHTML=`<span>${esc(scope)} · Showing ${shown? pageStart+1:0}–${shown?pageStart+shown:0} of ${total} ${isBranchStaff?'query-matched':'loaded matching'} samples</span><div><button type="button" class="secondary" data-worklist-page="prev" ${techopsWorklistPage<=1?'disabled':''}>Previous</button><button type="button" class="secondary" data-worklist-page="next" ${techopsWorklistPage>=pageCount?'disabled':''}>Next</button></div>`;}}
 const auditHost=$('techopsEmployeeAuditRows');if(auditHost&&canViewEmployeeAudit){let aq=db.from('employee_action_audit').select('id,employee_name_snapshot,branch_id,registration_no_snapshot,patient_name_snapshot,test_name_snapshot,from_status,to_status,created_at,remarks').order('created_at',{ascending:false}).limit(200);const {data:auditRows,error:auditError}=await aq;if(auditError)throw auditError;auditHost.innerHTML=(auditRows||[]).map(a=>`<tr><td>${new Date(a.created_at).toLocaleString('en-IN')}</td><td>${esc(a.employee_name_snapshot)}</td><td>${esc(a.registration_no_snapshot||'—')}</td><td>${esc(a.patient_name_snapshot||'—')}</td><td>${esc(a.test_name_snapshot||'—')}</td><td>${esc(a.from_status||'—')} → ${esc(a.to_status||'—')}</td><td>${esc(a.remarks||'—')}</td></tr>`).join('')||'<tr><td colspan="7">No employee-verified actions recorded yet.</td></tr>';}
 const b2cHost=$('techopsB2cTestRows');if(b2cHost){
  const stageLabel={registered:'Registered',sample_collected:'Sample collected',sample_accepted:'Sample accepted',sample_sent_to_thyrocare:'Sample sent to Thyrocare',awaiting_external_result:'Awaiting Thyrocare result',processing:'Processing started',processing_completed:'Processing completed',result_entry:'Result entry pending',technical_verification:'Technical verification',report_ready:'Report ready',delivered:'Report delivered',rejected:'Sample rejected',recollection_required:'Recollection required',cancelled:'Cancelled'};
  const terminal=['delivered','cancelled'];
  const canUpdateOwn=(t)=>{if(['admin','management','technical_head'].includes(techRole))return true;if(!isBranchStaff)return false;const own=Number(t.registration?.originating_branch_id)===Number(profile.branch_id),assigned=Number(t.effective_centre_id)===Number(profile.branch_id);if(t.external_provider==='thyrocare')return own; if(t.routing_type==='outsource')return own; return own;};
  const worklistMode=$('techopsB2cWorklistFilter')?.value||'open';
  b2cHost.innerHTML=techopsB2cTests.slice(0,300).map(t=>{const r=t.registration||{},centre=branches.find(b=>Number(b.id)===Number(t.effective_centre_id)),internal=t.routing_type==='outsource'&&!t.external_provider,mirror=t.internal_outsource?.latest||null,internalDispatched=!!mirror?.dispatched_at,start=t.external_provider==='thyrocare'?(t.external_sent_at||t.lab_received_at||r.created_at):(internal?r.created_at:(t.processing_started_at||t.lab_received_at||r.sample_accepted_at||r.created_at)),st=internal?(internalDispatched?'internal_outsource_dispatched':(mirror?.technical_status||mirror?.lifecycle_stage||'awaiting_collection')):(t.workflow_stage||t.test_status||'registered'),terminalStage=['delivered','dispatched','cancelled','rejected','recollection_required','internal_outsource_dispatched'].includes(String(st).toLowerCase())||!!(t.delivered_at||t.result_dispatched_at),endAt=t.delivered_at||t.result_dispatched_at||mirror?.dispatched_at,age=start?Math.max(0,((terminalStage&&endAt?new Date(endAt).getTime():Date.now())-new Date(start).getTime())/60000):null,limit=t.external_provider==='thyrocare'?{minutes:Number(t.external_expected_tat_hours||48)*60}:techopsResolveTestLimit(t.test_name_snapshot,t.test_id,t.effective_centre_id),late=!terminalStage&&age!=null&&limit.minutes>0&&age>limit.minutes,own=canUpdateOwn(t);let next=null,label='—';
   if(own&&!internal){if(st==='registered') [next,label]=['sample_collected','Mark collected'];else if(st==='sample_collected')[next,label]=['sample_accepted','Accept sample'];else if(t.external_provider==='thyrocare'&&st==='sample_accepted')[next,label]=['sample_sent_to_thyrocare','Mark sent to Thyrocare'];else if(t.external_provider==='thyrocare'&&st==='sample_sent_to_thyrocare')[next,label]=['awaiting_external_result','Confirm awaiting result'];else if(t.external_provider==='thyrocare'&&st==='awaiting_external_result')[next,label]=['result_entry','Start result entry'];else if(st==='sample_accepted'&&t.routing_type!=='outsource')[next,label]=['processing','Start processing'];else if(st==='processing')[next,label]=['processing_completed','Complete processing'];else if(st==='processing_completed')[next,label]=['result_entry','Send to result entry'];else if(st==='result_entry')[next,label]=['technical_verification','Submit for verification'];else if(st==='report_ready')[next,label]=['delivered','Confirm delivery'];}if(internal&&own&&internalDispatched&&Number(r.originating_branch_id)===Number(profile.branch_id)){next='delivered';label='Confirm patient delivery';}
   if(st==='technical_verification'&&canVerifyB2c&&(['admin','management','technical_head'].includes(techRole)||Number(r.originating_branch_id)===Number(profile.branch_id)))[next,label]=['report_ready','Verify & release'];
   const updated=t.workflow_updated_at?new Date(t.workflow_updated_at).toLocaleString('en-IN',{dateStyle:'short',timeStyle:'short'}):'—';
   const mirrorStage=internal?(internalDispatched?'Result dispatched to originating branch':(mirror?.technical_status==='completed'?'Processing completed':mirror?.technical_status==='processing'?'Processing started':mirror?.lifecycle_stage==='in_transit'?'Sample in transit':mirror?.lifecycle_stage==='assigned'?'Collection staff assigned':mirror?.lifecycle_stage==='lab_processing'?'Accepted at processing centre':'Awaiting collection')):null;const mirrorStaff=internal&&mirror?.employee_name?` · ${mirror.employee_name}`:'';const statusText=internal?mirrorStage:(stageLabel[st]||st.replaceAll('_',' '));const statusTime=internal&&mirror?.event_at?new Date(mirror.event_at).toLocaleString('en-IN',{dateStyle:'short',timeStyle:'short'}):updated;return `<tr data-b2c-terminal="${terminalStage?'1':'0'}" ${worklistMode==='open'&&terminalStage?'hidden':''} ${worklistMode==='completed'&&!terminalStage?'hidden':''}><td>${esc(r.registration_no||('B2C-'+r.id))}</td><td>${esc(r.patient_name||'—')}</td><td>${esc(t.test_name_snapshot||'—')}</td><td>${t.external_provider==='thyrocare'?'Thyrocare':esc(centre?.branch_name||'—')}</td><td><span class="techops-status ${st==='report_ready'||st==='delivered'||internalDispatched?'completed':st==='processing'||mirror?.technical_status==='processing'?'processing':'received'}">${esc(statusText)}${esc(mirrorStaff)}</span></td><td>${age==null?'—':techopsFmtDuration(age)}${late?' <span class="techops-alert">Overdue</span>':''}</td><td>${esc(statusTime)}</td><td>${next?`<button type="button" class="techops-stage-action techops-stage-action-${next}" data-tech-b2c-stage="${next}" data-tech-b2c-id="${t.id}">${label}</button>`:'Read-only tracking'}${internal&&t.internal_outsource?.events?.length?`<details class="b2c-internal-mirror-details"><summary>Processing-centre timeline (${t.internal_outsource.events.length})</summary><ol>${t.internal_outsource.events.map(ev=>`<li><strong>${esc(String(ev.event_type||'').replaceAll('_',' '))}</strong> · ${esc(ev.employee_name||('Employee #'+(ev.employee_id||'—')))} · ${ev.event_at?new Date(ev.event_at).toLocaleString('en-IN'):'—'}${ev.notes?`<br><small>${esc(ev.notes)}</small>`:''}</li>`).join('')}</ol></details>`:''}</td></tr>`;
  }).join('')||'<tr><td colspan="8">No B2C tests for this branch or assigned centre.</td></tr>';
 }
 if(!isBranchStaff)renderTechopsManagementReport();renderTechopsB2cEndToEndReport();if(!isBranchStaff||isTechCentreStaff)await loadTechnicalQc();const asof=$('techopsAsOf');if(asof)asof.textContent=`Updated ${new Date().toLocaleString('en-IN')}`;if(msgEl)msgEl.textContent='';
 }catch(e){if(msgEl)msgEl.textContent=`Technical dashboard could not load: ${e.message||'Apply the technical operations SQL migration first.'}`;}}
async function loadTechnicalQc(){const {data:templates,error:te}=await db.from('lab_qc_templates').select('id,branch_id,check_name,frequency,active').eq('active',true).order('branch_id').order('check_name');if(te)throw te;techopsTemplates=templates||[];const date=$('techopsQcHistoryDate')?.value||today;const {data:records,error:re}=await db.from('lab_qc_record_events').select('id,record_id,template_id,branch_id,check_date,result,remarks,corrective_action,performed_at,performed_by_name').eq('check_date',date).order('performed_at',{ascending:false});if(re)throw re;techopsQcRecords=records||[];const expected=techopsTemplates.length,completed=new Set(techopsQcRecords.map(x=>String(x.template_id))).size,failed=techopsQcRecords.filter(x=>x.result==='fail').length,pending=Math.max(0,expected-completed),pct=expected?Math.round(completed/expected*100):null;$('techopsQcKpis').innerHTML=[['Expected checks today',expected],['Completed',completed],['Compliance',pct==null?'Not configured':pct+'%'],['Out of range',failed],['Pending',pending]].map(([l,v])=>`<article><small>${l}</small><strong>${typeof v==='number'?v.toLocaleString('en-IN'):v}</strong></article>`).join('');
 const branch=$('techopsQcBranch'),old=branch?.value;if(branch){const qcBranches=String(profile?.role||'').toLowerCase()==='branch_staff'?[branches.find(b=>Number(b.id)===Number(profile.branch_id))].filter(Boolean):branches.filter(b=>[1,2,3].includes(Number(b.id)));branch.innerHTML=qcBranches.map(b=>`<option value="${b.id}">${esc(b.branch_name)}</option>`).join('');if(old)branch.value=old;}techopsFillQcTemplates();$('techopsQcRows').innerHTML=techopsQcRecords.map(r=>{const t=techopsTemplates.find(x=>Number(x.id)===Number(r.template_id));const b=branches.find(x=>Number(x.id)===Number(r.branch_id));return `<tr><td>${new Date(r.performed_at).toLocaleString('en-IN')}</td><td>${esc(b?.branch_name||'—')}</td><td>${esc(t?.check_name||'QC checklist item')}</td><td><span class="techops-status ${r.result==='fail'?'rejected':'completed'}">${r.result==='pass'?'Pass':r.result==='fail'?'Out of range':'N/A'}</span></td><td>${esc(r.remarks||'—')}</td><td>${esc(r.corrective_action||'—')}</td><td>${esc(r.performed_by_name||'—')}</td></tr>`;}).join('')||'<tr><td colspan="7">No QC records for this date.</td></tr>';}
function techopsFillQcTemplates(){const branch=Number($('techopsQcBranch')?.value||0),sel=$('techopsQcTemplate');if(!sel)return;const rows=techopsTemplates.filter(t=>Number(t.branch_id)===branch);sel.innerHTML='<option value="">Select checklist item</option>'+rows.map(t=>`<option value="${t.id}">${esc(t.check_name)}</option>`).join('');}
$('techopsTestSlaRows')?.addEventListener('click',e=>{const b=e.target.closest('[data-test-sla-clear]');if(!b)return;const i=b.dataset.testSlaClear;$(`[data-test-sla-hours=\"${i}\"]`).value=0;$(`[data-test-sla-minutes=\"${i}\"]`).value=0;});
$('techopsTestSlaSearch')?.addEventListener('input',applyTechopsTestSlaFilters);$('techopsTestSlaCategory')?.addEventListener('change',applyTechopsTestSlaFilters);
$('techopsTestSlaRows')?.addEventListener('change',e=>{const sel=e.target.closest('[data-test-sla-category]');if(!sel)return;const row=sel.closest('tr');row.dataset.testSpecial=sel.value==='special'?'1':'0';const badge=row.querySelector('.techops-test-sla-category');if(badge)badge.textContent=Number(row.querySelector('[data-test-sla-hours]')?.value||0)*60+Number(row.querySelector('[data-test-sla-minutes]')?.value||0)>0?'Individual SLA override':sel.value==='special'?'Special default':'Routine default';applyTechopsTestSlaFilters();});
$('techopsSlaForm')?.addEventListener('submit',async e=>{e.preventDefault();const names=JSON.parse($('techopsTestSlaRows')?.dataset.names||'[]'),test_sla_minutes={...(techopsSla.test_sla_minutes||{})};names.forEach((name,i)=>{const h=Number(document.querySelector(`[data-test-sla-hours=\"${i}\"]`)?.value||0),m=Number(document.querySelector(`[data-test-sla-minutes=\"${i}\"]`)?.value||0),v=h*60+m;if(v>0)test_sla_minutes[name.toLowerCase()]=v;else delete test_sla_minutes[name.toLowerCase()];});const payload={id:1,routine_lab_minutes:techopsMinutesFromInputs('techSlaRoutine'),special_lab_minutes:techopsMinutesFromInputs('techSlaSpecial'),normal_transit_minutes:techopsMinutesFromInputs('techSlaTransit'),kannur_transit_minutes:techopsMinutesFromInputs('techSlaKannur'),special_test_names:names.filter((name,i)=>document.querySelectorAll('[data-test-sla-category]')[i]?.value==='special'),test_sla_minutes,updated_at:new Date().toISOString()};if([payload.routine_lab_minutes,payload.special_lab_minutes,payload.normal_transit_minutes,payload.kannur_transit_minutes].some(v=>v<=0)){$('techopsSlaMessage').textContent='All SLA limits must be greater than zero.';return;}const {error}=await db.from('lab_tat_sla_settings').upsert(payload,{onConflict:'id'});if(error){$('techopsSlaMessage').textContent=error.message;return;}techopsSla={...techopsSla,...payload};$('techopsSlaMessage').textContent='SLA settings saved successfully.';await loadTechnicalOperations();});
$('techopsReportAgeingRows')?.addEventListener('click',e=>{const b=e.target.closest('[data-age-centre]');if(!b)return;const centreId=Number(b.dataset.ageCentre),bucket=Number(b.dataset.ageBucket),labels=['Under 2 hours','2–6 hours','6–24 hours','Over 24 hours'],now=Date.now(),period=$('techopsReportPeriod')?.value||'7',start=period==='all'?0:period==='today'?new Date(new Date().toDateString()).getTime():now-Number(period)*86400000,matches=techopsSamples.filter(r=>new Date(r.lab_received_at||r.request_date||0).getTime()>=start&&r.status==='accepted'&&(r.technical_status||'received')!=='dispatched'&&Number(r.processing_centre_id)===centreId).filter(r=>{const age=Math.max(0,(now-new Date(r.lab_received_at||now).getTime())/60000);return bucket===0?age<120:bucket===1?age>=120&&age<360:bucket===2?age>=360&&age<1440:age>=1440;});const panel=$('techopsPendingDrilldown'),title=$('techopsPendingDrilldownTitle'),rows=$('techopsPendingDrilldownRows');if(!panel||!rows)return;const centre=branches.find(x=>Number(x.id)===centreId),centreName=centre?.branch_name||'Processing centre';title.textContent=`${centreName} · ${labels[bucket]} · ${matches.length} samples`;techopsPendingDrilldownFileBase=`${centreName}-${labels[bucket]}-${new Date().toISOString().slice(0,10)}`.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');techopsPendingDrilldownExportRows=matches.map(r=>{const sender=branches.find(x=>Number(x.id)===Number(r.sender_branch_id)),age=Math.max(0,(now-new Date(r.lab_received_at||now).getTime())/60000);return [r.request_no||('#'+r.id),r.patient_name||'',sender?.branch_name||'',techopsStatusLabel(r.technical_status||'received'),r.lab_received_at?new Date(r.lab_received_at).toLocaleString('en-IN'):'',techopsFmtDuration(age)];});rows.innerHTML=matches.map(r=>{const sender=branches.find(x=>Number(x.id)===Number(r.sender_branch_id)),age=Math.max(0,(now-new Date(r.lab_received_at||now).getTime())/60000);return `<tr><td>${esc(r.request_no||('#'+r.id))}</td><td>${esc(r.patient_name||'—')}</td><td>${esc(sender?.branch_name||'—')}</td><td>${esc(techopsStatusLabel(r.technical_status||'received'))}</td><td>${r.lab_received_at?new Date(r.lab_received_at).toLocaleString('en-IN'):'—'}</td><td>${techopsFmtDuration(age)}</td></tr>`;}).join('')||'<tr><td colspan="6">No matching pending samples.</td></tr>';const exportBtn=$('techopsPendingDrilldownExport');if(exportBtn)exportBtn.disabled=!matches.length;panel.classList.remove('hidden');panel.scrollIntoView({behavior:'smooth',block:'start'});});
$('techopsPendingDrilldownExport')?.addEventListener('click',()=>{if(!techopsPendingDrilldownExportRows.length)return;const headers=['Request number','Patient name','Sending branch','Current stage','Lab received','Pending age'];const csvCell=v=>'"'+String(v??'').replace(/"/g,'""')+'"';const csv='\uFEFF'+[headers,...techopsPendingDrilldownExportRows].map(row=>row.map(csvCell).join(',')).join('\r\n');const blob=new Blob([csv],{type:'text/csv;charset=utf-8;'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=(techopsPendingDrilldownFileBase||'pending-samples')+'.csv';document.body.appendChild(a);a.click();a.remove();URL.revokeObjectURL(url);});
$('techopsPendingDrilldownClose')?.addEventListener('click',()=> $('techopsPendingDrilldown')?.classList.add('hidden'));
$('techopsReportPeriod')?.addEventListener('change',renderTechopsManagementReport);$('techopsB2cWorklistFilter')?.addEventListener('change',()=>{const mode=$('techopsB2cWorklistFilter').value;const rows=$('techopsB2cTestRows')?.querySelectorAll('tr[data-b2c-terminal]')||[];rows.forEach(row=>{const terminal=row.dataset.b2cTerminal==='1';row.hidden=mode==='open'?terminal:mode==='completed'?!terminal:false;});});['techopsB2cTatPeriod','techopsB2cTatBranch','techopsB2cTatStatus','techopsB2cTatDelay'].forEach(id=>$(id)?.addEventListener('change',renderTechopsB2cEndToEndReport));$('techopsB2cTatSearch')?.addEventListener('input',renderTechopsB2cEndToEndReport);$('techopsB2cTatKpis')?.addEventListener('click',e=>{if(!e.target.closest('[data-tat-kpi-late]'))return;const status=$('techopsB2cTatStatus'),delay=$('techopsB2cTatDelay');if(status)status.value='delivered';if(delay)delay.value='delivered_late';renderTechopsB2cEndToEndReport();$('techopsB2cTatDetailRows')?.closest('.b2c-tat-detail-card')?.scrollIntoView({behavior:'smooth',block:'start'});});$('techopsB2cTatKpis')?.addEventListener('keydown',e=>{if((e.key==='Enter'||e.key===' ')&&e.target.closest('[data-tat-kpi-late]')){e.preventDefault();e.target.closest('[data-tat-kpi-late]').click();}});$('techopsB2cTatDetailRows')?.addEventListener('click',e=>{const openBtn=e.target.closest('[data-tat-expand]');if(openBtn){const key=openBtn.dataset.tatExpand,row=$('techopsB2cTatDetailRows')?.querySelector(`[data-tat-detail="${key}"]`);if(!row)return;document.querySelector('.b2c-tat-report-modal')?.remove();const content=row.querySelector('td')?.innerHTML||'';const modal=document.createElement('div');modal.className='b2c-tat-report-modal';modal.setAttribute('role','dialog');modal.setAttribute('aria-modal','true');modal.setAttribute('aria-label','Full B2C test journey report');modal.innerHTML=`<div class="b2c-tat-report-backdrop" data-tat-modal-close></div><section class="b2c-tat-report-window"><header class="b2c-tat-report-header"><div><span>UNOMED + NEETHI · MANAGEMENT VIEW</span><h2>Complete test journey & staff accountability</h2><p>Stage duration, SLA status, handover owner and passkey-verified activity.</p></div><div class="b2c-tat-report-actions"><button type="button" class="secondary b2c-tat-print" data-tat-print>Print / Save PDF</button><button type="button" class="b2c-tat-report-close" data-tat-modal-close aria-label="Close report">×</button></div></header><div class="b2c-tat-report-content">${content}</div></section>`;document.body.appendChild(modal);modal.addEventListener('click',ev=>{if(ev.target.closest('[data-tat-modal-close]')){modal.remove();document.body.classList.remove('b2c-tat-modal-open');}});modal.querySelectorAll('.b2c-tat-audit-details').forEach(d=>d.open=true);modal.querySelector('[data-tat-print]')?.addEventListener('click',()=>window.print());document.body.classList.add('b2c-tat-modal-open');modal.querySelector('.b2c-tat-report-close')?.focus();return;}if(e.target.closest('[data-tat-modal-close]')){document.querySelector('.b2c-tat-report-modal')?.remove();document.body.classList.remove('b2c-tat-modal-open');return;}const patient=e.target.closest('[data-tat-patient]');if(!patient)return;const key=patient.dataset.tatPatient,row=$('techopsB2cTatDetailRows')?.querySelector(`[data-tat-detail="${key}"]`);if(row)row.hidden=!row.hidden;patient.setAttribute('aria-expanded',String(!!row&&!row.hidden));});document.addEventListener('keydown',e=>{if(e.key==='Escape'&&document.querySelector('.b2c-tat-report-modal')){document.querySelector('.b2c-tat-report-modal')?.remove();document.body.classList.remove('b2c-tat-modal-open');}});$('techopsB2cTatBranchPrint')?.addEventListener('click',()=>{const card=$('techopsB2cTatBranchCard');if(!card){alert('Branch comparison report is not available yet.');return;}const table=card.querySelector('table');const bodyRows=Array.from(table?.querySelectorAll('tbody tr')||[]).filter(r=>r.querySelectorAll('td').length>1);if(!bodyRows.length){alert('No branch comparison data is available to print. Please refresh the report and try again.');return;}const popup=window.open('','_blank');if(!popup){alert('Please allow pop-ups for this portal to create the PDF report.');return;}const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));const headers=Array.from(table.querySelectorAll('thead th')).map(x=>x.textContent.trim());const rows=bodyRows.map(r=>Array.from(r.querySelectorAll('td')).map(c=>c.textContent.trim()));const totalAt=label=>{const i=headers.findIndex(h=>h.toLowerCase()===label.toLowerCase());return i<0?0:rows.reduce((n,r)=>n+(Number(String(r[i]||'').replace(/[^0-9.-]/g,''))||0),0);};const branches=rows.length,tests=totalAt('Tests'),delivered=totalAt('Delivered'),open=totalAt('Open'),late=totalAt('Late'),completion=tests?Math.round(delivered/tests*100):0;const title=card.querySelector('h3')?.textContent.trim()||'Origin branch performance';const subtitle=card.querySelector('p')?.textContent.trim()||'Registration-to-delivery branch comparison';const now=new Date();const generated=now.toLocaleString('en-IN',{dateStyle:'medium',timeStyle:'short'});const tableHtml=`<table><thead><tr>${headers.map(h=>`<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(r=>`<tr>${r.map((v,i)=>`<td class="${i===0?'branch-name':''}">${esc(v)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;const doc=`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} · UNOMED + NEETHI</title><style>@page{size:A4 landscape;margin:14mm 12mm 16mm}*{box-sizing:border-box}html,body{margin:0;padding:0;background:#fff;color:#183247;font-family:Arial,Helvetica,sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}.report{width:100%;max-width:1200px;margin:0 auto}.topline{height:7px;background:linear-gradient(90deg,#087f83,#23a6a0);border-radius:8px;margin-bottom:20px}.brand{font-size:10px;letter-spacing:2px;font-weight:800;color:#087f83;text-transform:uppercase}.heading{display:flex;justify-content:space-between;align-items:flex-start;gap:20px;border-bottom:1px solid #dce6ec;padding-bottom:16px}.heading h1{font-size:25px;margin:7px 0 5px;color:#183247}.heading p{margin:0;color:#65798a;font-size:12px}.meta{text-align:right;color:#65798a;font-size:10px;line-height:1.6;white-space:nowrap}.summary{display:grid;grid-template-columns:repeat(5,1fr);gap:10px;margin:18px 0 20px}.metric{border:1px solid #dce6ec;border-radius:9px;padding:12px 14px;background:#f5f9fb}.metric span{display:block;color:#6b8090;font-size:9px;font-weight:800;letter-spacing:.7px;text-transform:uppercase}.metric strong{display:block;margin-top:7px;font-size:21px;color:#183247}.metric.alert strong{color:#bf4438}.section{font-size:13px;font-weight:800;margin:18px 0 9px}.table-wrap{border:1px solid #d8e3e9;border-radius:9px;overflow:hidden}table{width:100%;border-collapse:collapse;font-size:11px}thead{display:table-header-group}th{background:#eaf2f6;color:#38566a;text-align:left;text-transform:uppercase;font-size:9px;letter-spacing:.5px;padding:12px 10px;border-bottom:1px solid #d6e1e8}td{padding:12px 10px;border-bottom:1px solid #e4ebef;color:#334b5d;vertical-align:middle}tbody tr:nth-child(even){background:#f8fbfc}tbody tr:last-child td{border-bottom:0}.branch-name{font-weight:700;color:#183247}.footer{display:flex;justify-content:space-between;margin-top:18px;padding-top:9px;border-top:1px solid #dce6ec;color:#80909b;font-size:9px}.note{margin-top:10px;color:#70818d;font-size:9px}@media print{.report{max-width:none}.table-wrap{overflow:visible}tr{break-inside:avoid;page-break-inside:avoid}th,td{padding:10px 8px}.footer{position:fixed;bottom:-8mm;left:0;right:0}}</style></head><body><main class="report"><div class="topline"></div><header class="heading"><div><div class="brand">UNOMED + NEETHI · MANAGEMENT REPORT</div><h1>${esc(title)}</h1><p>${esc(subtitle)}</p></div><div class="meta">Generated: ${esc(generated)}<br>Confidential · Management use</div></header><section class="summary"><div class="metric"><span>Branches reported</span><strong>${branches}</strong></div><div class="metric"><span>Total tests</span><strong>${tests.toLocaleString('en-IN')}</strong></div><div class="metric"><span>Delivered</span><strong>${delivered.toLocaleString('en-IN')}</strong></div><div class="metric"><span>Open tests</span><strong>${open.toLocaleString('en-IN')}</strong></div><div class="metric alert"><span>Late tests</span><strong>${late.toLocaleString('en-IN')}</strong></div></section><div class="section">Branch-wise performance details</div><div class="table-wrap">${tableHtml}</div><div class="note">Completion rate across all listed branches: ${completion}%. Average total TAT is based on delivered tests, as shown in the live report.</div><footer class="footer"><span>UNOMED + NEETHI · Together for a Healthier Tomorrow</span><span>Branch performance · ${esc(generated)}</span></footer></main><script>window.addEventListener('load',()=>setTimeout(()=>{window.focus();window.print();},350));window.addEventListener('afterprint',()=>setTimeout(()=>window.close(),500));</script></body></html>`;popup.document.open();popup.document.write(doc);popup.document.close();});$('techopsB2cTatRefresh')?.addEventListener('click',()=>void loadTechnicalOperations());$('techopsB2cTatExport')?.addEventListener('click',exportTechopsB2cTat);$('techopsRefresh')?.addEventListener('click',()=>void loadTechnicalOperations({includeLegacy:true}));$('techopsStatusFilter')?.addEventListener('change',()=>{techopsWorklistPage=1;void loadTechnicalOperations({includeLegacy:true});});$('techopsWorklistPager')?.addEventListener('click',e=>{const b=e.target.closest('[data-worklist-page]');if(!b)return;techopsWorklistPage=Math.max(1,techopsWorklistPage+(b.dataset.worklistPage==='next'?1:-1));void loadTechnicalOperations({includeLegacy:true});});$('techopsQcBranch')?.addEventListener('change',techopsFillQcTemplates);$('techopsQcHistoryDate')?.addEventListener('change',()=>void loadTechnicalQc());$('techopsQcDate')?.setAttribute('value',today);$('techopsQcDate')?.setAttribute('max',today);
document.querySelectorAll('[data-tech-tab]').forEach(b=>b.addEventListener('click',()=>techopsTab(b.dataset.techTab)));
$('techopsQcForm')?.addEventListener('submit',async e=>{e.preventDefault();const result=$('techopsQcResult').value,action=$('techopsQcAction').value.trim();if(result==='fail'&&!action){$('techopsQcMessage').textContent='Corrective action is required for an out-of-range result.';return;}const {error}=await db.rpc('lab_qc_submit_check',{p_template_id:Number($('techopsQcTemplate').value),p_check_date:$('techopsQcDate').value,p_result:result,p_remarks:$('techopsQcRemarks').value.trim()||null,p_corrective_action:action||null});if(error){$('techopsQcMessage').textContent=error.message;return;}$('techopsQcMessage').textContent='QC record saved.';e.target.reset();$('techopsQcDate').value=today;$('techopsQcHistoryDate').value=today;await loadTechnicalQc();});
$('techopsTatPanel')?.addEventListener('click', async e => {
  const button = e.target.closest('[data-tech-stage]');
  if (!button || button.disabled) return;
  const requestId = Number(button.dataset.techId);
  const stage = button.dataset.techStage;
  const message = $('techopsGlobalMessage');
  const notify = (text, kind) => {
    if (!message) return;
    message.textContent = text;
    message.dataset.techUpdateState = kind;
    message.setAttribute('role', kind === 'error' ? 'alert' : 'status');
  };
  if (!Number.isSafeInteger(requestId) || requestId <= 0 ||
      !['processing','completed','dispatched'].includes(stage)) {
    notify('Invalid sample or technical stage.', 'error');
    return;
  }
  const previousLabel = button.textContent;
  button.disabled = true;
  button.textContent = 'Updating…';
  notify('Updating technical stage…', 'pending');
  try {
    const { error } = await db.rpc('lab_sample_update_stage', {
      p_request_id: requestId,
      p_stage: stage
    });
    if (error) {
      notify('Update not confirmed: ' + (error.message || 'Unknown error'), 'error');
      return;
    }
    await loadTechnicalOperations({includeLegacy:true});
    const current = $('techopsGlobalMessage');
    const refreshMessage = current?.textContent || '';
    if (refreshMessage.startsWith('Technical dashboard could not load:')) {
      notify('Stage updated, but dashboard refresh failed. Do not repeat the action blindly. ' + refreshMessage, 'error');
    } else {
      notify('Technical stage updated successfully.', 'success');
    }
  } catch (error) {
    console.error('[B2B technical stage]', {requestId, stage, error});
    notify('Update not confirmed. Refresh and check the current stage before retrying. ' + (error?.message || ''), 'error');
  } finally {
    button.disabled = false;
    button.textContent = previousLabel;
  }
});
$('techopsTatPanel')?.addEventListener('click',async e=>{const b=e.target.closest('[data-tech-b2c-stage]');if(!b)return;const pin=prompt('Enter your individual 4-digit employee passkey to confirm this action:');if(pin===null)return;if(!/^\d{4}$/.test(pin)){ $('techopsGlobalMessage').textContent='Enter a valid 4-digit employee passkey.';return;}let remarks=null;const stage=b.dataset.techB2cStage;const mandatory=['rejected','recollection_required','cancelled'].includes(stage);if(mandatory){remarks=prompt('Enter the reason for this status (required):');if(remarks===null||!remarks.trim())return;remarks=remarks.trim();}else if(confirm('Would you like to add a remark for this stage update?\n\nOK = Add remark\nCancel = Continue without a remark')){remarks=prompt('Enter an optional remark (patient condition, sample observation, delay or handover note):','');if(remarks===null)return;remarks=remarks.trim()||null;}b.disabled=true;const {error}=await db.rpc('lab_b2c_update_test_stage_with_pin',{p_test_line_id:Number(b.dataset.techB2cId),p_stage:stage,p_remarks:remarks,p_pin:pin});b.disabled=false;if(error){$('techopsGlobalMessage').textContent=error.message;return;}await loadTechnicalOperations();});

// ---------------- Inventory & Procurement module ----------------
let inventoryItemsCache = [], inventoryAssignmentsCache = [], inventoryEntriesCache = [], inventoryRequestsCache = [], inventoryMovementsCache = [];
let inventoryInvoiceCache = []; let inventoryInvoiceDraftLines = []; let inventoryInvoiceLineSeq = 1;
let approvedInvoiceEditor = null; let approvedInvoiceEditorSeq = 1;
let inventoryTestsCache = [], inventoryTestMappingsCache = [], inventoryDailyCountCache = null, inventoryTestStockCache = [];
let inventoryOpeningBatchesCache = [], inventoryOpeningLinesCache = [], inventoryCutoversCache = [];
const INVENTORY_OPENING_BRANCHES = ['GH Payyanur','Kambil','Kotty','Madakkara','Padichal','Trikaripur'];
let inventoryTestCountPage = 0, inventoryTestCountSearch = '';
const inventoryTestCountDrafts = new Map();
const INVENTORY_TEST_COUNT_PAGE_SIZE = 10;
let inventoryItemPage = 0;
let inventoryAssignmentPage = 0;
let inventoryMappingPage = 0;
let inventoryMovementPage = 0;
let inventoryCostingPage = 0;
let inventoryStockLedgerPage = 0;
let inventoryEditingItemId = null;
const inventoryManager = () => ['admin','management','manager'].includes(String(profile?.role||'').toLowerCase());
const inventoryUnitLabel = unit => ({ml:'ML',nos:'Nos',tests:'Tests'}[String(unit||'').toLowerCase()] || String(unit||''));
const inventoryDate = value => value ? String(value).slice(0,10) : '';
const inventoryFmtQty = value => Number(value||0).toLocaleString('en-IN',{maximumFractionDigits:3});
function inventorySetMessage(message, ok=false){const el=$('inventoryMessage');if(el){el.textContent=message||'';el.style.color=ok?'#087c68':'#b4233d';}}
function inventoryFillSelect(id, rows, labelFn, firstLabel){const el=$(id);if(!el)return;const previous=el.value;el.innerHTML=(firstLabel?`<option value="">${esc(firstLabel)}</option>`:'')+rows.map(r=>`<option value="${esc(r.id)}">${esc(labelFn(r))}</option>`).join('');if(rows.some(r=>String(r.id)===previous))el.value=previous;}
function inventoryBranchName(id){return branches.find(b=>String(b.id)===String(id))?.branch_name||`Branch ${id}`;}
function inventoryLatestByAssignment(){const map=new Map();for(const entry of inventoryEntriesCache){for(const line of entry.inventory_stock_entry_lines||[]){const key=String(line.assignment_id);if(!map.has(key))map.set(key,{...line,stock_date:entry.stock_date,submitted_at:entry.submitted_at});}}return map;}
function inventoryCurrentQty(assignment, latest){let qty=Number(latest?.quantity||0);const cutoff=latest?.stock_date||'0000-01-01';for(const movement of inventoryMovementsCache){if(String(movement.branch_id)!==String(assignment.branch_id)||String(movement.item_id)!==String(assignment.item_id)||inventoryDate(movement.movement_date)<=cutoff)continue;const amount=Number(movement.quantity||0);qty+=movement.movement_type==='consumption'?-amount:amount;}return qty;}
function inventoryStatus(assignment, latest){if(!latest)return {label:'Pending update',cls:'pending'};const qty=inventoryCurrentQty(assignment,latest),min=Number(assignment.min_stock||0);if(qty<=0)return {label:'Zero stock',cls:'critical'};if(min>0&&qty<=min)return {label:'Low stock',cls:'low'};return {label:'Normal',cls:'ok'};}
function inventoryDue(assignment, latest){if(!latest)return true;const d=new Date(`${latest.stock_date}T00:00:00`);d.setDate(d.getDate()+Number(assignment.reporting_frequency_days||1));const due=new Date(`${$('inventoryAsOfDate')?.value||today}T00:00:00`);return due>=d;}
function renderInventoryKpis(){const host=$('inventoryKpis');if(!host)return;const scoped=inventoryManager()?inventoryAssignmentsCache:inventoryAssignmentsCache.filter(a=>String(a.branch_id)===String(profile?.branch_id));const latest=inventoryLatestByAssignment();let low=0,pending=0;scoped.forEach(a=>{const s=inventoryStatus(a,latest.get(String(a.id)));if(s.cls==='low'||s.cls==='critical')low++;if(inventoryDue(a,latest.get(String(a.id))))pending++;});const reqPending=inventoryRequestsCache.filter(r=>r.status==='pending').length;const cards=[['Assigned items',scoped.length],['Low / critical',low],['Closing stock due',pending],['Pending procurement',reqPending]];host.innerHTML=cards.map(([l,v])=>`<article><small>${esc(l)}</small><strong>${Number(v).toLocaleString('en-IN')}</strong></article>`).join('');}
function inventoryMappedTestsForBranch(branchId){const mappedIds=new Set(inventoryTestMappingsCache.filter(m=>String(m.branch_id)===String(branchId)&&m.active).map(m=>String(m.test_id)));return inventoryTestsCache.filter(t=>t.active&&mappedIds.has(String(t.id)));}
function inventoryMappedTestCapacity(branchId,testId){
  const mappings=inventoryTestMappingsCache.filter(m=>String(m.branch_id)===String(branchId)&&String(m.test_id)===String(testId)&&m.active);
  if(!mappings.length)return {capacity:null,ready:false,reason:'Mapping required by Admin / Management'};
  const checks=mappings.map(m=>{
    const stock=inventoryTestStockCache.find(r=>String(r.branch_id)===String(branchId)&&String(r.test_id)===String(testId)&&String(r.item_id)===String(m.item_id));
    const available=stock?Number(stock.remaining_test_equivalent_units||0):0;
    return {capacity:Math.max(0,Math.floor(available)),stock};
  });
  const missing=checks.some(x=>!x.stock);
  const capacity=Math.min(...checks.map(x=>x.capacity));
  return {capacity,ready:!missing&&capacity>0,reason:missing?'Stock unavailable / mapping needs review':capacity<=0?'Stock unavailable':`Remaining capacity: ${capacity.toLocaleString('en-IN')} tests`};
}
function renderInventoryStaff(){const host=$('inventoryClosingRows');if(!host)return;const assignments=inventoryAssignmentsCache.filter(a=>String(a.branch_id)===String(profile?.branch_id));const latest=inventoryLatestByAssignment();if(!assignments.length){host.innerHTML='<p class="inventory-empty">No inventory items have been assigned to this branch yet. Please contact Admin / Management.</p>';return;}host.innerHTML=assignments.map(a=>{const item=a.inventory_items||inventoryItemsCache.find(i=>String(i.id)===String(a.item_id))||{};const old=latest.get(String(a.id));const st=inventoryStatus(a,old);if(inventoryDue(a,old)&&st.cls==='ok'){st.label='Update due';st.cls='pending';}return `<div class="inventory-closing-row" data-inventory-assignment="${esc(a.id)}"><div><strong>${esc(item.item_name||'Inventory item')}</strong><small>${esc(item.category||'')} · ${esc(inventoryUnitLabel(item.unit))} · Min ${inventoryFmtQty(a.min_stock)} ${esc(inventoryUnitLabel(item.unit))} · Every ${Number(a.reporting_frequency_days||1)} day(s)</small></div><div><label>Physical qty</label><input type="number" min="0" step="${['nos','tests'].includes(String(item.unit).toLowerCase())?'1':'0.001'}" required data-inventory-qty="${esc(a.id)}" placeholder="Enter qty" aria-label="Closing quantity for ${esc(item.item_name||'item')}"></div><div><small>Last submitted</small><strong>${old?`${inventoryFmtQty(old.quantity)} ${esc(old.unit||item.unit)}`:'No entry yet'}</strong><small>${old?esc(old.stock_date):'Awaiting first count'}</small></div><span class="inventory-stock-status ${st.cls}">${esc(st.label)}</span></div>`;}).join('');
const countHost=$('inventoryTestCountRows');if(countHost){const existingLines=inventoryDailyCountCache?.inventory_daily_test_count_lines||[];const existingMap=new Map(existingLines.map(l=>[String(l.test_id),Number(l.tests_performed||0)]));const activeTests=inventoryMappedTestsForBranch(profile?.branch_id);for(const [id,value] of existingMap){if(!inventoryTestCountDrafts.has(id))inventoryTestCountDrafts.set(id,String(value));}const q=inventoryTestCountSearch.trim().toLowerCase();const filtered=activeTests.filter(t=>!q||String(t.test_name||'').toLowerCase().includes(q));const pageCount=Math.max(1,Math.ceil(filtered.length/INVENTORY_TEST_COUNT_PAGE_SIZE));inventoryTestCountPage=Math.min(inventoryTestCountPage,pageCount-1);const pageRows=filtered.slice(inventoryTestCountPage*INVENTORY_TEST_COUNT_PAGE_SIZE,(inventoryTestCountPage+1)*INVENTORY_TEST_COUNT_PAGE_SIZE);const rowsHtml=pageRows.map(test=>{const mappings=inventoryTestMappingsCache.filter(m=>String(m.branch_id)===String(profile?.branch_id)&&String(m.test_id)===String(test.id)&&m.active);const capacityInfo=inventoryMappedTestCapacity(profile?.branch_id,test.id);const cap=capacityInfo.capacity;const branchReady=capacityInfo.ready;const capClass=cap===null?'':cap<=5?'critical':cap<=20?'low':'';const reagentText=mappings.length?mappings.map(m=>{const item=inventoryItemsCache.find(i=>String(i.id)===String(m.item_id));return `${item?.item_name||'Reagent'} · ${inventoryFmtQty(m.quantity_per_test)} ${inventoryUnitLabel(m.unit)}/test`;}).join(' + '):'Mapping required by Admin / Management';const draft=inventoryTestCountDrafts.has(String(test.id))?inventoryTestCountDrafts.get(String(test.id)):'';return `<div class="inventory-test-count-row"><div><strong>${esc(test.test_name)}</strong><small>${esc(reagentText)}</small></div><label>Tests performed today<input type="number" min="0" step="1" inputmode="numeric" data-inventory-test-count="1" data-test-id="${esc(test.id)}" value="${esc(draft)}" placeholder="Enter count" ${branchReady?'':'disabled'} max="${cap===null?0:Math.max(0,cap)}"></label><div class="inventory-test-capacity ${capClass}" data-test-capacity="${esc(test.id)}">${!mappings.length?'Mapping required':capacityInfo.reason}</div></div>`;}).join('');countHost.innerHTML=`<div class="inventory-test-count-toolbar"><input id="inventoryTestCountSearch" type="search" value="${esc(inventoryTestCountSearch)}" placeholder="Search test name…" aria-label="Search B2B tests"><span>${filtered.length} of ${activeTests.length} tests</span></div>${rowsHtml||'<p class="inventory-empty">No tests match your search.</p>'}<div class="inventory-test-count-pagination"><span>Page ${inventoryTestCountPage+1} of ${pageCount}</span><div><button type="button" class="secondary" data-test-count-page="${Math.max(0,inventoryTestCountPage-1)}" ${inventoryTestCountPage===0?'disabled':''}>Previous</button><button type="button" class="secondary" data-test-count-page="${Math.min(pageCount-1,inventoryTestCountPage+1)}" ${inventoryTestCountPage>=pageCount-1?'disabled':''}>Next</button></div></div>`;}inventoryFillSelect('inventoryRequestItem',assignments.map(a=>({id:a.item_id,item_name:a.inventory_items?.item_name||inventoryItemsCache.find(i=>String(i.id)===String(a.item_id))?.item_name||'Item'})),r=>r.item_name,'Select item');}
function renderInventoryTestMappings(){const rows=$('inventoryTestMappingRows');if(!rows)return;const query=String($('inventoryMappingSearch')?.value||'').trim().toLowerCase();const filtered=inventoryTestMappingsCache.filter(m=>{const branch=inventoryBranchName(m.branch_id),test=m.b2b_tests?.test_name||inventoryTestsCache.find(t=>String(t.id)===String(m.test_id))?.test_name||'Test',item=m.inventory_items?.item_name||inventoryItemsCache.find(i=>String(i.id)===String(m.item_id))?.item_name||'Item';return !query||[branch,test,item,inventoryUnitLabel(m.unit),m.active?'active':'inactive'].some(v=>String(v).toLowerCase().includes(query));});const size=Number($('inventoryMappingPageSize')?.value||10),pages=Math.max(1,Math.ceil(filtered.length/size));inventoryMappingPage=Math.min(inventoryMappingPage,pages-1);const start=inventoryMappingPage*size,shown=filtered.slice(start,start+size);rows.innerHTML=shown.map(m=>`<tr><td>${esc(inventoryBranchName(m.branch_id))}</td><td>${esc(m.b2b_tests?.test_name||inventoryTestsCache.find(t=>String(t.id)===String(m.test_id))?.test_name||'Test')}</td><td>${esc(m.inventory_items?.item_name||inventoryItemsCache.find(i=>String(i.id)===String(m.item_id))?.item_name||'Item')}</td><td>${inventoryFmtQty(m.quantity_per_test)}</td><td>${esc(inventoryUnitLabel(m.unit))}</td><td>${m.active?'Active':'Inactive'}</td><td><button type="button" class="secondary" data-inventory-map-edit="${esc(m.id)}">Edit</button> <button type="button" class="secondary" data-inventory-map-toggle="${esc(m.id)}">${m.active?'Deactivate':'Activate'}</button></td></tr>`).join('')||'<tr><td colspan="7">No matching test / reagent mappings found.</td></tr>';const info=$('inventoryMappingPageInfo');if(info)info.textContent=filtered.length?`Showing ${start+1}–${Math.min(start+size,filtered.length)} of ${filtered.length} mappings`:`Showing 0 of ${inventoryTestMappingsCache.length} mappings`;if($('inventoryMappingPrev'))$('inventoryMappingPrev').disabled=inventoryMappingPage===0;if($('inventoryMappingNext'))$('inventoryMappingNext').disabled=inventoryMappingPage>=pages-1;}
function addInventoryMapReagentRow(itemId='',qty='',unit=''){const host=$('inventoryMapReagentRows');if(!host)return;const options=inventoryItemsCache.map(i=>`<option value="${esc(i.id)}" ${String(i.id)===String(itemId)?'selected':''}>${esc(i.item_name)} · ${esc(inventoryUnitLabel(i.unit))}</option>`).join('');const selected=inventoryItemsCache.find(i=>String(i.id)===String(itemId));const row=document.createElement('div');row.className='inventory-map-reagent-row';row.innerHTML=`<select data-map-reagent-item required><option value="">Select reagent</option>${options}</select><input data-map-reagent-qty type="number" min="0.001" step="0.001" required placeholder="Consumption per test (base unit)" value="${esc(qty)}"><input data-map-reagent-unit type="text" readonly placeholder="Stock unit" value="${esc(selected?inventoryUnitLabel(selected.unit):unit)}"><button type="button" class="secondary" data-map-reagent-remove aria-label="Remove reagent">Remove</button>`;host.appendChild(row);}
async function saveInventoryTestMapping(event){event.preventDefault();if(!inventoryManager())return;const branchId=Number($('inventoryMapBranch').value),testId=Number($('inventoryMapTest').value);const rows=[...$('inventoryMapReagentRows').querySelectorAll('.inventory-map-reagent-row')];if(!branchId||!testId||!rows.length){inventorySetMessage('Choose a branch and B2B test, then add at least one reagent.');return;}const seen=new Set(),payloads=[];for(const row of rows){const itemId=Number(row.querySelector('[data-map-reagent-item]').value),qty=Number(row.querySelector('[data-map-reagent-qty]').value),item=inventoryItemsCache.find(i=>Number(i.id)===itemId),assigned=inventoryAssignmentsCache.some(a=>String(a.branch_id)===String(branchId)&&String(a.item_id)===String(itemId));if(!itemId||!item||!assigned||!Number.isFinite(qty)||qty<=0){inventorySetMessage(!assigned?'Assign every selected reagent to this branch in Branch Item Assignment before mapping it.':'Choose a reagent and enter a positive quantity for every row.');return;}if(seen.has(String(itemId))){inventorySetMessage('The same reagent is selected more than once. Keep one row per reagent.');return;}seen.add(String(itemId));payloads.push({branch_id:branchId,test_id:testId,item_id:itemId,quantity_per_test:qty,unit:item.unit,active:true,created_by:user.id,updated_at:new Date().toISOString()});}const {error}=await db.from('inventory_test_item_mappings').upsert(payloads,{onConflict:'branch_id,test_id,item_id'});if(error){inventorySetMessage(error.message);return;}event.target.reset();$('inventoryMapReagentRows').innerHTML='';addInventoryMapReagentRow();inventoryMappingPage=0;await loadInventoryModule();inventorySetMessage(`${payloads.length} reagent mapping(s) saved for this test and branch.`,true);}
async function handleInventoryTestMappingAction(event){const edit=event.target.closest('[data-inventory-map-edit]');const toggle=event.target.closest('[data-inventory-map-toggle]');const id=(edit||toggle)?.dataset.inventoryMapEdit||(toggle?.dataset.inventoryMapToggle);const row=inventoryTestMappingsCache.find(m=>String(m.id)===String(id));if(!row)return;if(edit){$('inventoryMapBranch').value=String(row.branch_id);$('inventoryMapTest').value=String(row.test_id);$('inventoryMapReagentRows').innerHTML='';addInventoryMapReagentRow(row.item_id,row.quantity_per_test,row.unit);$('inventoryTestMappingForm').scrollIntoView({behavior:'smooth',block:'center'});return;}if(toggle){const {error}=await db.from('inventory_test_item_mappings').update({active:!row.active,updated_at:new Date().toISOString()}).eq('id',row.id);if(error){inventorySetMessage(error.message);return;}await loadInventoryModule();inventorySetMessage(`Mapping ${row.active?'deactivated':'activated'}.`,true);}}
function renderInventoryItemMaster(){const itemRows=$('inventoryItemRows');if(!itemRows)return;const query=String($('inventoryItemSearch')?.value||'').trim().toLowerCase();const category=$('inventoryItemCategoryFilter')?.value||'all';const filtered=inventoryItemsCache.filter(item=>(!query||String(item.item_name||'').toLowerCase().includes(query))&&(category==='all'||String(item.category||'').toLowerCase()===category));const size=Number($('inventoryItemPageSize')?.value||20);const pages=Math.max(1,Math.ceil(filtered.length/size));inventoryItemPage=Math.min(inventoryItemPage,pages-1);const start=inventoryItemPage*size;const shown=filtered.slice(start,start+size);itemRows.innerHTML=shown.map(item=>`<tr><td>${esc(item.item_name)}</td><td>${esc(item.category||'')}</td><td>${esc(inventoryUnitLabel(item.unit))}</td><td>${inventoryFmtQty(item.consumption_per_test||0)}</td><td><button type="button" class="secondary" data-inventory-item-action="edit" data-item-id="${esc(item.id)}">Edit</button></td></tr>`).join('')||'<tr><td colspan="5">No matching inventory items.</td></tr>';const count=$('inventoryItemCount');if(count)count.textContent=`${filtered.length} of ${inventoryItemsCache.length} active items`;const info=$('inventoryItemPageInfo');if(info)info.textContent=filtered.length?`Showing ${start+1}–${Math.min(start+size,filtered.length)} of ${filtered.length}`:'Showing 0 items';if($('inventoryItemPrev'))$('inventoryItemPrev').disabled=inventoryItemPage===0;if($('inventoryItemNext'))$('inventoryItemNext').disabled=inventoryItemPage>=pages-1;}
function renderInventoryManagement(){renderInventoryItemMaster();const latest=inventoryLatestByAssignment();const selectedBranch=$('inventoryBranchFilter')?.value||'';const scopedAssignments=inventoryAssignmentsCache.filter(a=>!selectedBranch||String(a.branch_id)===String(selectedBranch));const scopedRequests=inventoryRequestsCache.filter(r=>!selectedBranch||String(r.branch_id)===String(selectedBranch));const scopedMovements=inventoryMovementsCache.filter(m=>!selectedBranch||String(m.branch_id)===String(selectedBranch));const alerts=[];for(const a of scopedAssignments){const item=a.inventory_items||inventoryItemsCache.find(i=>String(i.id)===String(a.item_id))||{};const last=latest.get(String(a.id));const st=inventoryStatus(a,last);const due=inventoryDue(a,last);if(st.cls!=='ok'||due){alerts.push({a,item,last,st,due});}}
const alertHost=$('inventoryAlertList');if(alertHost){if(!alerts.length){alertHost.innerHTML='<p class="inventory-empty">All assigned inventory is within configured limits and closing stock is up to date.</p>';}else{const grouped=new Map();for(const x of alerts){const key=String(x.a.branch_id);if(!grouped.has(key))grouped.set(key,[]);grouped.get(key).push(x);}alertHost.classList.add('inventory-branch-alert-list');alertHost.innerHTML=[...grouped.entries()].map(([branchId,rows])=>{const critical=rows.filter(x=>x.st.cls==='critical').length,low=rows.filter(x=>x.st.cls==='low').length,due=rows.filter(x=>x.due).length;const details=rows.map(x=>{const qty=x.last?`${inventoryFmtQty(inventoryCurrentQty(x.a,x.last))} ${inventoryUnitLabel(x.item.unit)} (ledger)`:'No closing entry';const cls=x.st.cls==='critical'?'is-critical':x.st.cls==='low'?'is-low':x.due?'is-pending':'';const title=x.st.cls==='critical'?'Zero stock':x.st.cls==='low'?'Below minimum':x.due?'Closing stock overdue':'Stock alert';return `<article class="inventory-alert-card ${cls}"><strong>${esc(x.item.item_name||'Item')}</strong><small>${esc(title)} · Available: ${esc(qty)}</small><small>Minimum: ${inventoryFmtQty(x.a.min_stock)} ${esc(inventoryUnitLabel(x.item.unit))} · Frequency: ${Number(x.a.reporting_frequency_days||1)} day(s) · Last count: ${x.last?esc(x.last.stock_date):'Never submitted'}</small></article>`;}).join('');return `<details class="inventory-branch-alert"><summary><span><strong>${esc(inventoryBranchName(branchId))}</strong><small>${rows.length} item alert(s) · ${due} closing due · ${low+critical} low / critical</small></span><span class="inventory-branch-alert-count">${rows.length} alerts</span></summary><div class="inventory-branch-alert-items">${details}</div></details>`;}).join('');}}
const assignRows=$('inventoryAssignmentRows');if(assignRows){const q=String($('inventoryAssignmentSearch')?.value||'').trim().toLowerCase();const filteredAssignments=scopedAssignments.filter(a=>{const item=a.inventory_items||inventoryItemsCache.find(i=>String(i.id)===String(a.item_id))||{};return !q||String(item.item_name||'').toLowerCase().includes(q)||inventoryBranchName(a.branch_id).toLowerCase().includes(q);});const pageSize=Number($('inventoryAssignmentPageSize')?.value||10);const pageCount=Math.max(1,Math.ceil(filteredAssignments.length/pageSize));inventoryAssignmentPage=Math.min(inventoryAssignmentPage,pageCount-1);const start=inventoryAssignmentPage*pageSize;const pageRows=filteredAssignments.slice(start,start+pageSize);assignRows.innerHTML=pageRows.map(a=>{const item=a.inventory_items||inventoryItemsCache.find(i=>String(i.id)===String(a.item_id))||{};const last=latest.get(String(a.id));const qty=last?inventoryCurrentQty(a,last):null;const st=inventoryStatus(a,last);return `<tr><td>${esc(inventoryBranchName(a.branch_id))}</td><td><strong>${esc(item.item_name||'—')}</strong><small class="inventory-register-sub">${esc(item.category||'')} · ${esc(inventoryUnitLabel(item.unit))} · Last: ${last?esc(last.stock_date):'Never'}</small></td><td>${qty===null?'—':`${inventoryFmtQty(qty)} ${esc(inventoryUnitLabel(item.unit))}`}</td><td>${inventoryFmtQty(a.min_stock)} ${esc(inventoryUnitLabel(item.unit))}</td><td>${inventoryFmtQty(a.reorder_qty)} · ${Number(a.reporting_frequency_days||1)}d</td><td><span class="inventory-status-pill ${st.cls==='critical'||st.cls==='low'?'rejected':st.cls==='pending'?'pending':'approved'}">${esc(st.label)}</span></td></tr>`;}).join('')||'<tr><td colspan="6">No branch assignments match your search.</td></tr>';const info=$('inventoryAssignmentPageInfo');if(info)info.textContent=filteredAssignments.length?`Showing ${start+1}–${Math.min(start+pageSize,filteredAssignments.length)} of ${filteredAssignments.length} assignments`:'Showing 0 assignments';if($('inventoryAssignmentPrev'))$('inventoryAssignmentPrev').disabled=inventoryAssignmentPage===0;if($('inventoryAssignmentNext'))$('inventoryAssignmentNext').disabled=inventoryAssignmentPage>=pageCount-1;}
const requests=$('inventoryPurchaseRows');if(requests)requests.innerHTML=scopedRequests.map(r=>{const lines=r.inventory_purchase_request_lines||[];const itemText=lines.map(l=>`${l.inventory_items?.item_name||'Item'}: ${inventoryFmtQty(l.requested_qty)} ${inventoryUnitLabel(l.unit)}`).join('<br>');const actions=r.status==='pending'?`<button type="button" data-inventory-request-action="approved" data-request-id="${esc(r.id)}">Approve</button><button type="button" class="secondary" data-inventory-request-action="rejected" data-request-id="${esc(r.id)}">Reject</button>`:r.status==='approved'?`<button type="button" data-inventory-request-action="received" data-request-id="${esc(r.id)}">Mark received</button>`:'—';return `<tr><td>${esc(inventoryDate(r.created_at))}</td><td>${esc(inventoryBranchName(r.branch_id))}</td><td>${itemText||'—'}</td><td><span class="inventory-status-pill ${esc(r.status)}">${esc(r.status)}</span></td><td>${esc(r.notes||'')}</td><td><div class="inventory-action-group">${actions}</div></td></tr>`;}).join('')||'<tr><td colspan="6">No procurement requests found.</td></tr>';
const movements=$('inventoryMovementRows');if(movements){const query=String($('inventoryMovementSearch')?.value||'').trim().toLowerCase();const filteredMovements=scopedMovements.filter(m=>{const item=m.inventory_items?.item_name||'Item',branch=inventoryBranchName(m.branch_id),reference=m.reference||m.remarks||'';return !query||[inventoryDate(m.movement_date),branch,item,m.movement_type,reference,inventoryUnitLabel(m.inventory_items?.unit)].some(v=>String(v).toLowerCase().includes(query));});const pageSize=Number($('inventoryMovementPageSize')?.value||10),pageCount=Math.max(1,Math.ceil(filteredMovements.length/pageSize));inventoryMovementPage=Math.min(inventoryMovementPage,pageCount-1);const start=inventoryMovementPage*pageSize,pageRows=filteredMovements.slice(start,start+pageSize);movements.innerHTML=pageRows.map(m=>`<tr><td>${esc(inventoryDate(m.movement_date))}</td><td>${esc(inventoryBranchName(m.branch_id))}</td><td>${esc(m.inventory_items?.item_name||'Item')}</td><td>${esc(m.movement_type)}</td><td>${inventoryFmtQty(m.quantity)} ${esc(inventoryUnitLabel(m.inventory_items?.unit))}</td><td>${esc(m.reference||m.remarks||'—')}</td></tr>`).join('')||'<tr><td colspan="6">No matching stock movements found.</td></tr>';const info=$('inventoryMovementPageInfo');if(info)info.textContent=filteredMovements.length?`Showing ${start+1}–${Math.min(start+pageSize,filteredMovements.length)} of ${filteredMovements.length} movements`:`Showing 0 of ${scopedMovements.length} movements`;if($('inventoryMovementPrev'))$('inventoryMovementPrev').disabled=inventoryMovementPage===0;if($('inventoryMovementNext'))$('inventoryMovementNext').disabled=inventoryMovementPage>=pageCount-1;}
}
function ensureInventoryCostingPanel(){
  const host=$('inventoryManagementPanel'); if(!host||$('inventoryCostingPanel')) return;
  host.insertAdjacentHTML('beforeend', `<section id="inventoryCostingPanel" class="inventory-costing-panel"><div class="inventory-costing-head"><div><span class="inventory-costing-eyebrow">INVENTORY INTELLIGENCE</span><h3>Costing & Test-equivalent Stock</h3><p>Live values from approved purchase batches and the stock ledger.</p></div><button type="button" class="secondary" id="inventoryCostingRefresh">Refresh</button></div><div id="inventoryCostingMessage" class="inventory-costing-note">Loading costing data…</div><div id="inventoryCostingKpis" class="inventory-costing-kpis"></div><div class="inventory-stock-ledger-head"><div><h4>Branch Stock Ledger & Low-stock Intelligence</h4><p>Current balances are read from the approved cutover-aware stock view. Reagent rows are deduplicated across mapped tests.</p></div><div class="inventory-stock-ledger-actions"><input type="search" id="inventoryStockLedgerSearch" placeholder="Search branch or reagent…" aria-label="Search stock ledger"><select id="inventoryStockLedgerFilter"><option value="all">All stock</option><option value="zero">Zero stock</option><option value="low">Below minimum</option><option value="healthy">Healthy</option></select><label class="inventory-ledger-page-size">Rows <select id="inventoryStockLedgerPageSize"><option value="10" selected>10</option><option value="25">25</option><option value="50">50</option><option value="100">100</option></select></label></div></div><div id="inventoryStockLedgerKpis" class="inventory-costing-kpis"></div><div class="inventory-ledger-resultbar"><span id="inventoryStockLedgerResultInfo">Showing 0 rows</span><button type="button" class="secondary" id="inventoryStockLedgerClear">Clear filters</button></div><div class="inventory-costing-table-wrap"><table class="inventory-costing-table inventory-stock-ledger-table"><thead><tr><th>Branch</th><th>Reagent</th><th>Available stock</th><th>Minimum</th><th>Reorder qty</th><th>Avg. cost / unit</th><th>Estimated stock value</th><th>Status</th></tr></thead><tbody id="inventoryStockLedgerRows"><tr><td colspan="8">Loading stock ledger…</td></tr></tbody></table></div><div class="inventory-costing-pagination inventory-ledger-pagination"><span id="inventoryStockLedgerPageInfo">Showing 0 rows</span><div><button type="button" class="secondary" id="inventoryStockLedgerPrev" disabled>Previous</button><button type="button" class="secondary" id="inventoryStockLedgerNext" disabled>Next</button></div></div><div id="inventoryStockLedgerNote" class="inventory-costing-note"></div><section id="inventoryReorderPlanner" class="inventory-reorder-planner"><div class="inventory-reorder-head"><div><span class="inventory-costing-eyebrow">PROCUREMENT INTELLIGENCE</span><h4>Reagent Reorder Recommendations</h4><p>Read-only planning based on current branch stock, existing minimum/reorder settings and recorded consumption.</p></div><div class="inventory-reorder-controls"><label>Usage history <select id="inventoryReorderLookback"><option value="30" selected>30 days</option><option value="60">60 days</option><option value="90">90 days</option></select></label><label>Coverage target <select id="inventoryReorderCoverage"><option value="7">7 days</option><option value="14" selected>14 days</option><option value="30">30 days</option></select></label></div></div><div id="inventoryReorderKpis" class="inventory-costing-kpis"></div><div class="inventory-reorder-toolbar"><input type="search" id="inventoryReorderSearch" placeholder="Search branch or reagent…"><select id="inventoryReorderFilter"><option value="all">All recommendations</option><option value="order">Order suggested</option><option value="review">Review settings</option><option value="no-usage">No usage history</option></select><label>Rows <select id="inventoryReorderPageSize"><option value="10" selected>10</option><option value="25">25</option><option value="50">50</option></select></label></div><div class="inventory-costing-table-wrap"><table class="inventory-costing-table inventory-reorder-table"><thead><tr><th>Branch</th><th>Reagent</th><th>Available</th><th>Avg. daily use</th><th>Minimum</th><th>Coverage need</th><th>Suggested order</th><th>Estimated cost</th><th>Basis</th></tr></thead><tbody id="inventoryReorderRows"><tr><td colspan="9">Loading reorder recommendations…</td></tr></tbody></table></div><div class="inventory-costing-pagination"><span id="inventoryReorderPageInfo">Showing 0 rows</span><div><button type="button" class="secondary" id="inventoryReorderPrev" disabled>Previous</button><button type="button" class="secondary" id="inventoryReorderNext" disabled>Next</button></div></div><p id="inventoryReorderNote" class="inventory-costing-note">Recommendations do not create purchase requests or change stock. Review quantities and use the existing procurement request workflow.</p></section><div class="inventory-costing-toolbar"><input type="search" id="inventoryCostingSearch" placeholder="Search branch, reagent or test…" aria-label="Search costing stock rows"><label>Show <select id="inventoryCostingPageSize"><option value="10" selected>10</option><option value="25">25</option><option value="50">50</option><option value="100">100</option></select> entries</label></div><div class="inventory-costing-table-wrap"><table class="inventory-costing-table"><thead><tr><th>Branch</th><th>Reagent</th><th>Test</th><th>Available base stock</th><th>Test capacity</th><th>Avg. cost / base unit</th><th>Reagent cost / test</th></tr></thead><tbody id="inventoryCostingRows"><tr><td colspan="7">Loading…</td></tr></tbody></table></div><div class="inventory-costing-pagination"><span id="inventoryCostingPageInfo">Showing 0 rows</span><div><button type="button" class="secondary" id="inventoryCostingPrev" disabled>Previous</button><button type="button" class="secondary" id="inventoryCostingNext" disabled>Next</button></div></div><div class="inventory-recon-head"><h4>Pending physical reconciliation</h4><input type="search" id="inventoryReconSearch" placeholder="Search branch, reagent or date…"><select id="inventoryReconPageSize"><option value="10" selected>10 rows</option><option value="25">25 rows</option><option value="50">50 rows</option></select></div><div id="inventoryReconRows" class="inventory-recon-list">Loading…</div><div id="inventoryReconPagination" class="inventory-exception-pagination"></div><div class="inventory-audit-head"><div><h4>Daily Consumption Audit</h4><p>Test counts, reagent deductions and estimated reagent cost by branch.</p></div><button type="button" class="secondary" id="inventoryConsumptionRefresh">Refresh audit</button></div><div id="inventoryConsumptionKpis" class="inventory-costing-kpis"></div><div class="inventory-costing-toolbar"><input type="search" id="inventoryConsumptionSearch" placeholder="Search branch, test or reagent…"><select id="inventoryConsumptionDays"><option value="7">Last 7 days</option><option value="30" selected>Last 30 days</option><option value="90">Last 90 days</option></select></div><div class="inventory-costing-table-wrap"><table class="inventory-costing-table inventory-audit-table"><thead><tr><th>Date</th><th>Branch</th><th>Test</th><th>Tests</th><th>Reagent</th><th>Consumed</th><th>Est. reagent cost</th></tr></thead><tbody id="inventoryConsumptionRows"><tr><td colspan="7">Loading…</td></tr></tbody></table></div><div class="inventory-financial-intelligence"><div class="inventory-financial-head"><div><span class="inventory-costing-eyebrow">PHASE 3C · FINANCIAL INTELLIGENCE</span><h4>Inventory Cost & Branch Financial Summary</h4><p>Read-only analysis from approved weighted-average purchase costs, current stock balances and recorded reagent deductions.</p></div><button type="button" class="secondary" id="inventoryFinancialRefresh">Refresh analysis</button></div><div id="inventoryFinancialKpis" class="inventory-costing-kpis"><div class="inventory-costing-kpi"><span>Loading financial analysis</span><strong>—</strong></div></div><div class="inventory-costing-table-wrap"><table class="inventory-costing-table"><thead><tr><th>Branch</th><th>Network</th><th>Valued closing stock</th><th>Unvalued reagent rows</th><th>Priced consumption</th><th>Estimated consumption cost</th><th>Cost coverage</th></tr></thead><tbody id="inventoryFinancialRows"><tr><td colspan="7">Loading financial summary…</td></tr></tbody></table></div><div id="inventoryFinancialNote" class="inventory-costing-note">Costs are shown only where approved supplier invoice cost batches exist. Missing cost is not treated as zero.</div></div><div class="inventory-cost-readiness"><div class="inventory-financial-head"><div><span class="inventory-costing-eyebrow">PHASE 3C · COST DATA READINESS</span><h4>Purchase Cost Mapping & Readiness Audit</h4><p>Checks approved invoice lines against recorded cost batches. This is a read-only diagnostic; it does not post or alter costs.</p></div><button type="button" class="secondary" id="inventoryCostReadinessRefresh">Refresh cost audit</button></div><div id="inventoryCostReadinessKpis" class="inventory-costing-kpis"></div><div class="inventory-costing-table-wrap"><table class="inventory-costing-table"><thead><tr><th>Branch</th><th>Supplier / Invoice</th><th>Invoice date</th><th>Invoice status</th><th>Lines</th><th>Mapped lines</th><th>Cost batches</th><th>Readiness</th></tr></thead><tbody id="inventoryCostReadinessRows"><tr><td colspan="8">Loading purchase cost audit…</td></tr></tbody></table></div><div id="inventoryCostReadinessNote" class="inventory-costing-note">Cost batches are created from approved supplier invoice lines. A missing cost batch is reported, never estimated as zero.</div><div class="inventory-control-centre" id="inventoryControlCentre"><div class="inventory-financial-head"><div><span class="inventory-costing-eyebrow">PHASE 4 · OPERATIONS CONTROL</span><h4>Inventory Management Control Centre</h4><p>Operational exceptions and pending actions across UNOMED and NEETHI. Read-only monitoring; no stock is changed here.</p></div><button type="button" class="secondary" id="inventoryControlRefresh">Refresh control centre</button></div><div id="inventoryControlKpis" class="inventory-costing-kpis"></div><div class="inventory-control-grid"><div><div class="inventory-control-subhead"><h5>Stock exceptions & reorder priority</h5><span class="inventory-control-caption">Existing stock ledger · no new stock movements</span></div><div class="inventory-costing-table-wrap"><table class="inventory-costing-table"><thead><tr><th>Priority</th><th>Branch</th><th>Reagent</th><th>Available</th><th>Minimum</th><th>Suggested reorder</th></tr></thead><tbody id="inventoryControlStockRows"><tr><td colspan="6">Loading…</td></tr></tbody></table></div></div><div><div class="inventory-control-subhead"><h5>Pending management actions</h5><span class="inventory-control-caption">Links to existing approval and reconciliation screens</span></div><div id="inventoryControlPendingRows" class="inventory-recon-list">Loading…</div></div></div><h5>Test mapping coverage</h5><div id="inventoryControlMappingRows" class="inventory-costing-table-wrap"><table class="inventory-costing-table"><thead><tr><th>Branch</th><th>Active tests</th><th>Mapped tests</th><th>Unmapped tests</th></tr></thead><tbody id="inventoryControlMappingBody"><tr><td colspan="4">Loading…</td></tr></tbody></table></div><div class="inventory-exception-workbench"><div class="inventory-financial-head"><div><span class="inventory-costing-eyebrow">PHASE 4.1 · EXCEPTION REVIEW</span><h4>Inventory Exception Resolution Workbench</h4><p>Drill into stock and mapping exceptions. Review actions here are navigation-only; no stock or mappings are changed.</p></div><div class="inventory-exception-filters"><input type="search" id="inventoryExceptionSearch" placeholder="Search branch, test or reagent…"><select id="inventoryExceptionType"><option value="all">All exceptions</option><option value="stock">Stock exceptions</option><option value="mapping">Unmapped tests</option><option value="pending">Pending actions</option></select></div></div><div class="inventory-exception-tabs"><button type="button" class="secondary active" data-inventory-exception-tab="stock">Stock review</button><button type="button" class="secondary" data-inventory-exception-tab="mapping">Mapping review</button><button type="button" class="secondary" data-inventory-exception-tab="pending">Pending actions</button></div><div id="inventoryExceptionDetail" class="inventory-exception-detail"><p>Choose an exception category to inspect its details.</p></div></div><div id="inventoryControlNote" class="inventory-costing-note">Monitoring uses existing branch assignments, test mappings, stock balances and approval queues.</div></div></div></section>`);
  $('inventoryCostingRefresh')?.addEventListener('click',()=>void loadInventoryCosting());
  $('inventoryFinancialRefresh')?.addEventListener('click',()=>{void loadInventoryCosting();void loadInventoryConsumptionAudit();});
  $('inventoryCostReadinessRefresh')?.addEventListener('click',()=>void loadInventoryCostReadiness());
  $('inventoryReconSearch')?.addEventListener('input',()=>{inventoryReconPage=0;renderInventoryReconciliationQueue();});
  $('inventoryReconPageSize')?.addEventListener('change',()=>{inventoryReconPage=0;renderInventoryReconciliationQueue();});
  $('inventoryReconPagination')?.addEventListener('click',e=>{const b=e.target.closest('[data-recon-page]');if(!b)return;inventoryReconPage=Math.max(0,inventoryReconPage+Number(b.dataset.reconPage));renderInventoryReconciliationQueue();});
  $('inventoryControlRefresh')?.addEventListener('click',()=>{void loadInventoryCosting();void loadInventoryCostReadiness();});
  $('inventoryExceptionSearch')?.addEventListener('input',()=>{inventoryExceptionPage=0;renderInventoryExceptionWorkbench();});
  $('inventoryExceptionType')?.addEventListener('change',e=>{const tab=e.target.value==='all'?'stock':e.target.value;setInventoryExceptionTab(tab);});
  $('inventoryExceptionDetail')?.addEventListener('change',e=>{if(e.target.id==='inventoryExceptionPageSize'){inventoryExceptionPageSize=Number(e.target.value)||10;inventoryExceptionPage=0;renderInventoryExceptionWorkbench();}});
  $('inventoryExceptionDetail')?.addEventListener('click',e=>{const b=e.target.closest('[data-exception-page]');if(!b)return;inventoryExceptionPage=Math.max(0,inventoryExceptionPage+Number(b.dataset.exceptionPage));renderInventoryExceptionWorkbench();});
  document.querySelectorAll('[data-inventory-exception-tab]').forEach(btn=>btn.addEventListener('click',()=>setInventoryExceptionTab(btn.dataset.inventoryExceptionTab)));
  $('inventoryExceptionDetail')?.addEventListener('click',handleInventoryExceptionReview);
  $('inventoryControlCentre')?.addEventListener('click',event=>{const jump=event.target.closest('[data-inventory-control-jump]');if(!jump)return;const target=jump.dataset.inventoryControlJump;if(target==='stock'||target==='mapping'||target==='pending'){setInventoryExceptionTab(target);$('inventoryExceptionDetail')?.scrollIntoView({behavior:'smooth',block:'start'});}else if(target==='reconciliation')$('inventoryReconRows')?.scrollIntoView({behavior:'smooth',block:'center'});});
  $('inventoryStockLedgerSearch')?.addEventListener('input',()=>{inventoryStockLedgerPage=0;renderInventoryStockLedger();});
  $('inventoryStockLedgerFilter')?.addEventListener('change',()=>{inventoryStockLedgerPage=0;renderInventoryStockLedger();});
  $('inventoryStockLedgerPageSize')?.addEventListener('change',()=>{inventoryStockLedgerPage=0;renderInventoryStockLedger();});
  $('inventoryStockLedgerPrev')?.addEventListener('click',()=>{inventoryStockLedgerPage=Math.max(0,inventoryStockLedgerPage-1);renderInventoryStockLedger();});
  $('inventoryStockLedgerNext')?.addEventListener('click',()=>{inventoryStockLedgerPage++;renderInventoryStockLedger();});
  $('inventoryStockLedgerClear')?.addEventListener('click',()=>{if($('inventoryStockLedgerSearch'))$('inventoryStockLedgerSearch').value='';if($('inventoryStockLedgerFilter'))$('inventoryStockLedgerFilter').value='all';inventoryStockLedgerPage=0;renderInventoryStockLedger();});
  ['inventoryReorderLookback','inventoryReorderCoverage','inventoryReorderFilter','inventoryReorderPageSize'].forEach(id=>$(id)?.addEventListener('change',()=>{inventoryReorderPage=0;renderInventoryReorderPlanner();}));
  $('inventoryReorderSearch')?.addEventListener('input',()=>{inventoryReorderPage=0;renderInventoryReorderPlanner();});
  $('inventoryReorderPrev')?.addEventListener('click',()=>{inventoryReorderPage=Math.max(0,inventoryReorderPage-1);renderInventoryReorderPlanner();});
  $('inventoryReorderNext')?.addEventListener('click',()=>{inventoryReorderPage++;renderInventoryReorderPlanner();});
  $('inventoryConsumptionRefresh')?.addEventListener('click',()=>void loadInventoryConsumptionAudit());
  $('inventoryConsumptionSearch')?.addEventListener('input',renderInventoryConsumptionAudit);
  $('inventoryConsumptionDays')?.addEventListener('change',()=>void loadInventoryConsumptionAudit());
  $('inventoryCostingSearch')?.addEventListener('input',()=>{inventoryCostingPage=0;renderInventoryCostingRows();});
  $('inventoryCostingPageSize')?.addEventListener('change',()=>{inventoryCostingPage=0;renderInventoryCostingRows();});
  $('inventoryCostingPrev')?.addEventListener('click',()=>{inventoryCostingPage=Math.max(0,inventoryCostingPage-1);renderInventoryCostingRows();});
  $('inventoryCostingNext')?.addEventListener('click',()=>{inventoryCostingPage++;renderInventoryCostingRows();});
}

let inventoryStockLedgerRows=[];
let inventoryReorderConsumptionRows=[];
let inventoryReorderPage=0;
let inventoryPendingReconRows=[];
let inventoryReconPage=0;

function renderInventoryControlCentre(){
  if(!$('inventoryControlCentre'))return;
  const stock=inventoryStockLedgerRows||[];
  const zero=stock.filter(r=>r.status==='zero'),low=stock.filter(r=>r.status==='low');
  const activeBranches=(typeof branches!=='undefined'?branches:[]).filter(b=>b.active!==false);
  const activeTests=(inventoryTestsCache||[]).filter(t=>t.active!==false);
  const mappingRows=activeBranches.map(branch=>{
    const mapped=new Set((inventoryTestMappingsCache||[]).filter(m=>String(m.branch_id)===String(branch.id)&&m.active).map(m=>String(m.test_id)));
    const missing=activeTests.filter(t=>!mapped.has(String(t.id)));
    return {branch,active:activeTests.length,mapped:activeTests.length-missing.length,missing};
  });
  const unmapped=mappingRows.reduce((n,r)=>n+r.missing.length,0);
  const pendingInvoices=(inventoryInvoiceCache||[]).filter(x=>x.status==='pending');
  const pendingRequests=(inventoryRequestsCache||[]).filter(x=>x.status==='pending');
  const pendingRecons=Number(window.inventoryPendingReconciliations||0);
  const pendingTotal=pendingInvoices.length+pendingRequests.length+pendingRecons;
  const host=$('inventoryControlKpis');
  if(host)host.innerHTML=[
    ['Zero-stock balances',zero.length],
    ['Below-minimum balances',low.length],
    ['Unmapped branch/test pairs',unmapped],
    ['Pending approvals & reconciliations',pendingTotal]
  ].map(([label,value])=>`<div class="inventory-costing-kpi"><span>${esc(label)}</span><strong>${esc(value)}</strong></div>`).join('');

  const stockBody=$('inventoryControlStockRows');
  const exceptions=[...zero,...low].sort((a,b)=>(a.status==='zero'?-1:0)-(b.status==='zero'?-1:0)||inventoryBranchName(a.branch_id).localeCompare(inventoryBranchName(b.branch_id))||a.item_name.localeCompare(b.item_name));
  if(stockBody)stockBody.innerHTML=exceptions.slice(0,40).map(r=>{
    const priority=r.status==='zero'?'Critical':'Reorder';
    const suggested=Number(r.reorder_qty||0)>0?inventoryFmtQty(r.reorder_qty):'Not configured';
    return `<tr><td><span class="inventory-control-priority ${r.status==='zero'?'critical':'warning'}">${priority}</span></td><td>${esc(inventoryBranchName(r.branch_id))}</td><td><strong>${esc(r.item_name)}</strong></td><td>${inventoryFmtQty(r.available)} ${esc(inventoryUnitLabel(r.unit))}</td><td>${inventoryFmtQty(r.min_stock)} ${esc(inventoryUnitLabel(r.unit))}</td><td>${esc(suggested)} ${Number(r.reorder_qty||0)>0?esc(inventoryUnitLabel(r.unit)):''}</td></tr>`;
  }).join('')||'<tr><td colspan="6">No zero or below-minimum reagent balances in the current stock view.</td></tr>';

  const pending=$('inventoryControlPendingRows');
  if(pending)pending.innerHTML=[
    `<div class="inventory-recon-row inventory-control-action"><div><strong>Supplier invoices awaiting approval</strong><small>${pendingInvoices.length} pending invoice(s)</small></div><button type="button" class="secondary" data-inventory-control-jump="pending">Review queue</button></div>`,
    `<div class="inventory-recon-row inventory-control-action"><div><strong>Purchase requests awaiting review</strong><small>${pendingRequests.length} pending request(s)</small></div><button type="button" class="secondary" data-inventory-control-jump="pending">Review queue</button></div>`,
    `<div class="inventory-recon-row inventory-control-action"><div><strong>Physical stock reconciliations</strong><small>${pendingRecons} pending reconciliation(s)</small></div><button type="button" class="secondary" data-inventory-control-jump="reconciliation">Open records</button></div>`,
    `<div class="inventory-recon-row inventory-control-action"><div><strong>Unmapped branch/test pairs</strong><small>${unmapped} active test mapping gap(s)</small></div><button type="button" class="secondary" data-inventory-control-jump="mapping">Review mappings</button></div>`
  ].join('');

  const mappingBody=$('inventoryControlMappingBody');
  if(mappingBody)mappingBody.innerHTML=mappingRows.map(r=>`<tr><td>${esc(r.branch.branch_name)}</td><td>${r.active}</td><td>${r.mapped}</td><td>${r.missing.length}</td></tr>`).join('')||'<tr><td colspan="4">Branch list unavailable.</td></tr>';
  const note=$('inventoryControlNote');
  if(note)note.textContent='This control centre reuses existing branch stock balances, active test mappings, purchase approval queues and pending reconciliation records. Reorder quantities are suggestions from the existing branch assignment; no purchase orders, stock movements or approvals are created here.';
  renderInventoryExceptionWorkbench();
}

let inventoryExceptionTab='stock';
let inventoryExceptionPage=0;
let inventoryExceptionPageSize=10;
function setInventoryExceptionTab(tab){inventoryExceptionTab=tab;inventoryExceptionPage=0;document.querySelectorAll('[data-inventory-exception-tab]').forEach(b=>b.classList.toggle('active',b.dataset.inventoryExceptionTab===tab));const sel=$('inventoryExceptionType');if(sel)sel.value=tab;renderInventoryExceptionWorkbench();}
function renderInventoryExceptionWorkbench(){
  const host=$('inventoryExceptionDetail');if(!host)return;
  const q=String($('inventoryExceptionSearch')?.value||'').trim().toLowerCase();
  const stock=(inventoryStockLedgerRows||[]).filter(r=>r.status==='zero'||r.status==='low');
  const activeBranchList=(typeof branches!=='undefined'?branches:[]).filter(b=>b.active!==false);
  const tests=(inventoryTestsCache||[]).filter(t=>t.active!==false);
  const missing=[];
  activeBranchList.forEach(branch=>{
    const mapped=new Set((inventoryTestMappingsCache||[]).filter(m=>String(m.branch_id)===String(branch.id)&&m.active).map(m=>String(m.test_id)));
    tests.filter(t=>!mapped.has(String(t.id))).forEach(t=>missing.push({branch,test:t}));
  });
  const invoices=(inventoryInvoiceCache||[]).filter(x=>x.status==='pending').map(x=>({kind:'Supplier invoice',branch:inventoryBranchName(x.branch_id),ref:x.invoice_number||x.supplier_name||x.id,created:x.created_at,id:x.id}));
  const requests=(inventoryRequestsCache||[]).filter(x=>x.status==='pending').map(x=>({kind:'Purchase request',branch:inventoryBranchName(x.branch_id),ref:x.id,created:x.created_at,id:x.id}));
  const pending=[...invoices,...requests].sort((a,b)=>(a.created?new Date(a.created).getTime():Infinity)-(b.created?new Date(b.created).getTime():Infinity));
  const matches=(...v)=>!q||v.some(x=>String(x??'').toLowerCase().includes(q));
  let rows=[],table='',note='',branchSummary='';
  if(inventoryExceptionTab==='stock'){
    rows=stock.filter(r=>matches(inventoryBranchName(r.branch_id),r.item_name,r.status))
      .sort((a,b)=>(a.status==='zero'?-1:0)-(b.status==='zero'?-1:0)||inventoryBranchName(a.branch_id).localeCompare(inventoryBranchName(b.branch_id))||a.item_name.localeCompare(b.item_name));
    const byBranch=new Map();
    rows.forEach(r=>{const key=String(r.branch_id);if(!byBranch.has(key))byBranch.set(key,{name:inventoryBranchName(r.branch_id),zero:0,low:0,total:0});const v=byBranch.get(key);v.total++;if(r.status==='zero')v.zero++;else if(r.status==='low')v.low++;});
    branchSummary=`<section class="inventory-exception-branch-section"><div class="inventory-exception-branch-heading"><strong>Top branches by stock exceptions</strong><span>Top 6 · based on matching exception counts</span></div><div class="inventory-exception-branch-summary">${[...byBranch.values()].sort((a,b)=>b.zero-a.zero||b.low-a.low||a.name.localeCompare(b.name)).slice(0,6).map(b=>`<div class="inventory-exception-branch-chip"><strong>${esc(b.name)}</strong><span><i class="zero">${b.zero} zero</i><i class="low">${b.low} low</i></span></div>`).join('')||'<span class="inventory-muted">No branch exceptions match the current search.</span>'}</div></section>`;
    note='Zero balance means the current stock view reports 0 base units. It does not establish whether opening stock was never entered or stock was consumed. Verify opening balance and ledger history before treating it as a physical shortage.';
  }else if(inventoryExceptionTab==='mapping'){
    rows=missing.filter(x=>matches(x.branch.branch_name,x.test.test_name||x.test.name))
      .sort((a,b)=>String(a.branch.branch_name).localeCompare(String(b.branch.branch_name))||String(a.test.test_name||a.test.name).localeCompare(String(b.test.test_name||b.test.name)));
    note='“No active mapping found” does not prove that a test consumes a reagent. Some tests may intentionally require no reagent mapping. Confirm the test and reagent requirement with Admin / Management before creating a mapping.';
  }else{
    rows=pending.filter(x=>matches(x.kind,x.branch,x.ref));
    note='Pending invoice and purchase-request rows are shown oldest first. Physical reconciliation items are managed in the existing reconciliation queue below.';
  }
  const total=rows.length,pages=Math.max(1,Math.ceil(total/inventoryExceptionPageSize));
  inventoryExceptionPage=Math.min(inventoryExceptionPage,pages-1);
  const startRow=inventoryExceptionPage*inventoryExceptionPageSize;
  const shown=rows.slice(startRow,startRow+inventoryExceptionPageSize);
  const range=total?`Showing ${startRow+1}–${Math.min(startRow+inventoryExceptionPageSize,total)} of ${total}`:'Showing 0 of 0';
  if(inventoryExceptionTab==='stock'){
    table=`<table class="inventory-costing-table inventory-exception-table"><thead><tr><th>Balance status</th><th>Branch</th><th>Reagent</th><th>Available</th><th>Minimum</th><th>Reorder quantity</th><th>Review guidance</th></tr></thead><tbody>${shown.map(r=>`<tr><td><span class="inventory-control-priority ${r.status==='zero'?'critical':'warning'}">${r.status==='zero'?'Zero balance':'Below minimum'}</span></td><td>${esc(inventoryBranchName(r.branch_id))}</td><td><strong>${esc(r.item_name)}</strong></td><td>${inventoryFmtQty(r.available)} ${esc(inventoryUnitLabel(r.unit))}</td><td>${inventoryFmtQty(r.min_stock)} ${esc(inventoryUnitLabel(r.unit))}</td><td>${inventoryFmtQty(r.reorder_qty)} ${esc(inventoryUnitLabel(r.unit))}</td><td><span class="inventory-stock-status ${r.status}">${r.status==='zero'?'Verify opening stock & ledger':'Review reorder requirement'}</span></td></tr>`).join('')||'<tr><td colspan="7">No stock exceptions match this search.</td></tr>'}</tbody></table>`;
  }else if(inventoryExceptionTab==='mapping'){
    table=`<table class="inventory-costing-table inventory-exception-table"><thead><tr><th>Branch</th><th>Test</th><th>Mapping status</th><th>Review</th></tr></thead><tbody>${shown.map(x=>`<tr><td>${esc(x.branch.branch_name)}</td><td><strong>${esc(x.test.test_name||x.test.name||'Unnamed test')}</strong></td><td><span class="inventory-stock-status low">No active mapping found</span></td><td><button type="button" class="secondary" data-inventory-exception-review="mapping" data-branch-id="${esc(x.branch.id)}" data-test-id="${esc(x.test.id)}">Open mapping form</button></td></tr>`).join('')||'<tr><td colspan="4">No unmapped tests match this search.</td></tr>'}</tbody></table>`;
  }else{
    table=`<table class="inventory-costing-table inventory-exception-table"><thead><tr><th>Action type</th><th>Branch</th><th>Reference</th><th>Age</th><th>Status</th></tr></thead><tbody>${shown.map(x=>{const age=x.created?Math.max(0,Math.floor((Date.now()-new Date(x.created).getTime())/86400000))+' day(s)':'Date unavailable';return `<tr><td>${esc(x.kind)}</td><td>${esc(x.branch)}</td><td>${esc(x.ref)}</td><td>${esc(age)}</td><td><span class="inventory-stock-status low">Pending review</span></td></tr>`;}).join('')||'<tr><td colspan="5">No pending invoice or purchase request matches this search.</td></tr>'}</tbody></table>`;
  }
  host.innerHTML=`<div class="inventory-exception-summary"><strong>${range}</strong><span>${inventoryExceptionTab==='mapping'?'unmapped branch/test pairs':inventoryExceptionTab==='stock'?'stock exceptions':'pending actions'}</span></div>${branchSummary}<div class="inventory-costing-table-wrap inventory-exception-table-wrap">${table}</div><div class="inventory-exception-pagination inventory-exception-pagination-bottom"><label>Rows per page <select id="inventoryExceptionPageSize"><option value="10" ${inventoryExceptionPageSize===10?'selected':''}>10</option><option value="25" ${inventoryExceptionPageSize===25?'selected':''}>25</option><option value="50" ${inventoryExceptionPageSize===50?'selected':''}>50</option><option value="100" ${inventoryExceptionPageSize===100?'selected':''}>100</option></select></label><span>Page ${inventoryExceptionPage+1} of ${pages}</span><div><button type="button" class="secondary" data-exception-page="-1" ${inventoryExceptionPage===0?'disabled':''}>Previous</button><button type="button" class="secondary" data-exception-page="1" ${inventoryExceptionPage>=pages-1?'disabled':''}>Next</button></div></div><p class="inventory-costing-note">${note}</p>`;
}
function handleInventoryExceptionReview(event){const btn=event.target.closest('[data-inventory-exception-review="mapping"]');if(!btn)return;const branch=$('inventoryMapBranch'),test=$('inventoryMapTest');if(branch)branch.value=String(btn.dataset.branchId);if(test)test.value=String(btn.dataset.testId);$('inventoryTestMappingForm')?.scrollIntoView({behavior:'smooth',block:'center'});}

function renderInventoryStockLedger(){
  const q=String($('inventoryStockLedgerSearch')?.value||'').trim().toLowerCase();
  const filter=$('inventoryStockLedgerFilter')?.value||'all';
  const rows=inventoryStockLedgerRows
    .filter(r=>[inventoryBranchName(r.branch_id),r.item_name].some(v=>String(v||'').toLowerCase().includes(q)))
    .filter(r=>filter==='all'||r.status===filter);
  const zero=inventoryStockLedgerRows.filter(r=>r.status==='zero').length;
  const low=inventoryStockLedgerRows.filter(r=>r.status==='low').length;
  const priced=inventoryStockLedgerRows.filter(r=>r.stock_value!==null);
  const value=priced.reduce((a,r)=>a+r.stock_value,0);
  const host=$('inventoryStockLedgerKpis');
  if(host)host.innerHTML=[['Branch / reagent balances',inventoryStockLedgerRows.length],['Zero stock',zero],['Below minimum / reorder',low],['Valued stock rows',`${priced.length} · ₹${value.toLocaleString('en-IN',{maximumFractionDigits:2})}`]].map(([l,v])=>`<div class="inventory-costing-kpi"><span>${esc(l)}</span><strong>${esc(v)}</strong></div>`).join('');
  const size=Math.max(1,Number($('inventoryStockLedgerPageSize')?.value||10));
  const pages=Math.max(1,Math.ceil(rows.length/size));
  inventoryStockLedgerPage=Math.min(inventoryStockLedgerPage,pages-1);
  const start=inventoryStockLedgerPage*size;
  const shown=rows.slice(start,start+size);
  const body=$('inventoryStockLedgerRows');
  if(body)body.innerHTML=shown.map(r=>`<tr><td>${esc(inventoryBranchName(r.branch_id))}</td><td><strong>${esc(r.item_name)}</strong></td><td>${inventoryFmtQty(r.available)} ${esc(inventoryUnitLabel(r.unit))}</td><td>${inventoryFmtQty(r.min_stock)} ${esc(inventoryUnitLabel(r.unit))}</td><td>${inventoryFmtQty(r.reorder_qty)} ${esc(inventoryUnitLabel(r.unit))}</td><td>${r.unit_cost===null?'Cost unavailable':`₹${r.unit_cost.toLocaleString('en-IN',{maximumFractionDigits:4})}`}</td><td>${r.stock_value===null?'Not valued':`₹${r.stock_value.toLocaleString('en-IN',{maximumFractionDigits:2})}`}</td><td><span class="inventory-stock-status ${r.status}">${r.status==='zero'?'Zero stock':r.status==='low'?'Below minimum':'Healthy'}</span></td></tr>`).join('')||'<tr><td colspan="8">No stock rows match this search or filter.</td></tr>';
  const range=rows.length?`Showing ${start+1}–${Math.min(start+size,rows.length)} of ${rows.length} matching rows`:'Showing 0 matching rows';
  if($('inventoryStockLedgerResultInfo'))$('inventoryStockLedgerResultInfo').textContent=range;
  if($('inventoryStockLedgerPageInfo'))$('inventoryStockLedgerPageInfo').textContent=`Page ${inventoryStockLedgerPage+1} of ${pages}`;
  if($('inventoryStockLedgerPrev'))$('inventoryStockLedgerPrev').disabled=inventoryStockLedgerPage===0;
  if($('inventoryStockLedgerNext'))$('inventoryStockLedgerNext').disabled=inventoryStockLedgerPage>=pages-1;
  const note=$('inventoryStockLedgerNote');if(note)note.textContent='Balance source: inventory_test_equivalent_stock. One row per branch and reagent; values are not summed across tests. Stock value is shown only where a weighted-average unit cost exists.';
}

function renderInventoryCostingRows(){
  const all=window.inventoryCostingVisibleRows||[], query=String($('inventoryCostingSearch')?.value||'').trim().toLowerCase();
  const filtered=all.filter(r=>[inventoryBranchName(r.branch_id),r.item_name,r.test_name].some(v=>String(v||'').toLowerCase().includes(query)));
  const size=Number($('inventoryCostingPageSize')?.value||10), pages=Math.max(1,Math.ceil(filtered.length/size));
  inventoryCostingPage=Math.min(inventoryCostingPage,pages-1); const start=inventoryCostingPage*size, shown=filtered.slice(start,start+size);
  const host=$('inventoryCostingRows'); if(host)host.innerHTML=shown.map(r=>`<tr><td>${esc(inventoryBranchName(r.branch_id))}</td><td><strong>${esc(r.item_name)}</strong></td><td>${esc(r.test_name)}</td><td>${inventoryFmtQty(r.current_base_qty)} ${esc(inventoryUnitLabel(r.stock_unit))}</td><td><strong>${inventoryFmtQty(r.remaining_test_equivalent_units)}</strong></td><td>₹${Number(r.weighted_avg_cost_per_base_unit||0).toLocaleString('en-IN',{maximumFractionDigits:4})}</td><td><strong>₹${(Number(r.weighted_avg_cost_per_base_unit||0)*Number(r.quantity_per_test||0)).toLocaleString('en-IN',{maximumFractionDigits:4})}</strong></td></tr>`).join('')||'<tr><td colspan="7">No matching costing rows found.</td></tr>';
  const info=$('inventoryCostingPageInfo'); if(info)info.textContent=filtered.length?`Showing ${start+1}–${Math.min(start+size,filtered.length)} of ${filtered.length} rows`:`Showing 0 of ${all.length} rows`;
  if($('inventoryCostingPrev'))$('inventoryCostingPrev').disabled=inventoryCostingPage===0;
  if($('inventoryCostingNext'))$('inventoryCostingNext').disabled=inventoryCostingPage>=pages-1;
}

async function loadInventoryCostReadiness(){
  if(!db||!inventoryManager())return;
  const body=$('inventoryCostReadinessRows'),kpis=$('inventoryCostReadinessKpis'),note=$('inventoryCostReadinessNote');
  if(body)body.innerHTML='<tr><td colspan="8">Checking approved purchase invoices and cost batches…</td></tr>';
  const batchRes=await db.from('inventory_cost_batches').select('id,branch_id,invoice_id,invoice_line_id,item_id,supplier_name,invoice_number,invoice_date,base_qty,landed_cost,cost_per_base_unit').limit(5000);
  if(batchRes.error){if(body)body.innerHTML=`<tr><td colspan="8">Cost batch audit unavailable: ${esc(batchRes.error.message)}</td></tr>`;if(note)note.textContent='Could not read inventory_cost_batches. No cost values have been changed.';return;}
  const batches=batchRes.data||[],batchByLine=new Map(batches.map(x=>[String(x.invoice_line_id),x]));
  const invoices=inventoryInvoiceCache||[],approved=invoices.filter(x=>x.status==='approved');
  let approvedLines=0,mappedLines=0,batchedLines=0,missingItem=0,missingBatch=0;
  const rows=approved.map(inv=>{const lines=inv.inventory_purchase_invoice_lines||[];let mapped=0,batched=0;for(const line of lines){approvedLines++;if(line.item_id){mapped++;mappedLines++;}else missingItem++;if(batchByLine.has(String(line.id))){batched++;batchedLines++;}else missingBatch++;}
    let state='Ready';if(!inv.stock_posted_at)state='Approved · stock not posted';else if(lines.some(l=>!l.item_id))state='Needs item mapping';else if(batched!==lines.length)state='Cost batch missing';
    return {branch:inventoryBranchName(inv.branch_id),supplier:inv.supplier_name||'—',invoice:inv.invoice_number||'—',date:inv.invoice_date||'—',status:inv.status,lines:lines.length,mapped,batched,state};});
  if(kpis)kpis.innerHTML=[['Approved invoices',approved.length],['Approved invoice lines',approvedLines],['Lines with item mapping',`${mappedLines} / ${approvedLines}`],['Cost batches recorded',`${batchedLines} / ${approvedLines}`]].map(([l,v])=>`<div class="inventory-costing-kpi"><span>${esc(l)}</span><strong>${esc(v)}</strong></div>`).join('');
  if(body)body.innerHTML=rows.map(r=>`<tr><td>${esc(r.branch)}</td><td>${esc(r.supplier)} / ${esc(r.invoice)}</td><td>${esc(r.date)}</td><td>${esc(r.status)}</td><td>${r.lines}</td><td>${r.mapped} / ${r.lines}</td><td>${r.batched} / ${r.lines}</td><td><span class="inventory-cost-readiness-status">${esc(r.state)}</span></td></tr>`).join('')||'<tr><td colspan="8">No approved supplier invoices are available yet. Enter and approve a real supplier invoice to create cost batches.</td></tr>';
  if(note)note.textContent=`Read-only audit: ${missingItem} approved invoice lines have no item mapping; ${missingBatch} approved invoice lines have no matching cost batch. ${batches.length} cost-batch records currently exist. No missing costs are assumed to be ₹0.`;
}

async function loadInventoryCosting(){
  if(!db||!inventoryManager()){
    const message=!db?'Database connection is not ready.':'This section requires an Admin / Management role.';
    ['inventoryStockLedgerRows','inventoryCostingRows','inventoryReorderRows'].forEach(id=>{const el=$(id);if(el)el.innerHTML=`<tr><td colspan="9">${esc(message)}</td></tr>`;});
    return;
  }
  ensureInventoryCostingPanel();
  const note=$('inventoryCostingMessage');if(note)note.textContent='Loading branch stock balances…';
  try{
    // The stock view is the only blocking dependency for the stock and costing tables.
    // Reconciliation, cost summaries and consumption history are loaded independently below.
    const stockRes=await db.from('inventory_test_equivalent_stock')
      .select('branch_id,item_id,test_id,item_name,test_name,stock_unit,quantity_per_test,current_base_qty,remaining_test_equivalent_units,weighted_avg_cost_per_base_unit')
      .order('branch_id').order('item_name').limit(1500);
    if(stockRes.error)throw new Error('Stock view: '+stockRes.error.message);
    const rows=stockRes.data||[];
    const branchFilter=$('inventoryBranchFilter')?.value||'';
    const visible=rows.filter(r=>!branchFilter||String(r.branch_id)===String(branchFilter));
    const pairMap=new Map();
    for(const r of visible){
      const key=`${r.branch_id}:${r.item_id}`;
      if(!pairMap.has(key)){
        const a=(inventoryAssignmentsCache||[]).find(x=>String(x.branch_id)===String(r.branch_id)&&String(x.item_id)===String(r.item_id));
        const available=Number(r.current_base_qty||0),min=Number(a?.min_stock||0),reorder=Number(a?.reorder_qty||0);
        const unitCost=r.weighted_avg_cost_per_base_unit==null?null:Number(r.weighted_avg_cost_per_base_unit);
        let status='healthy';if(available<=0)status='zero';else if(min>0&&available<min)status='low';
        pairMap.set(key,{branch_id:r.branch_id,item_id:r.item_id,item_name:r.item_name||`Item ${r.item_id}`,unit:r.stock_unit||a?.inventory_items?.unit||'',available,min_stock:min,reorder_qty:reorder,unit_cost:Number.isFinite(unitCost)&&unitCost>0?unitCost:null,stock_value:Number.isFinite(unitCost)&&unitCost>0?available*unitCost:null,status});
      }
    }
    inventoryStockLedgerRows=[...pairMap.values()].sort((a,b)=>inventoryBranchName(a.branch_id).localeCompare(inventoryBranchName(b.branch_id))||a.item_name.localeCompare(b.item_name));
    renderInventoryStockLedger();
    // Isolate the new planner so a rendering issue cannot prevent the existing costing screen.
    try{renderInventoryReorderPlanner();}catch(plannerError){
      console.error('Reorder planner render error:',plannerError);
      if($('inventoryReorderRows'))$('inventoryReorderRows').innerHTML=`<tr><td colspan="9">Reorder planner display error: ${esc(plannerError.message||plannerError)}</td></tr>`;
    }
    renderInventoryFinancialIntelligence();
    renderInventoryControlCentre();
    window.inventoryCostingVisibleRows=visible;inventoryCostingPage=0;renderInventoryCostingRows();
    if($('inventoryCostingKpis'))$('inventoryCostingKpis').innerHTML=[
      ['Mapped reagent/test rows',visible.length],
      ['Unique reagents',new Set(visible.map(r=>r.item_id)).size],
      ['Total base stock',inventoryFmtQty(visible.reduce((a,r)=>a+Number(r.current_base_qty||0),0))],
      ['Pending reconciliations','Loading…']
    ].map(([l,v])=>`<div class="inventory-costing-kpi"><span>${esc(l)}</span><strong>${esc(v)}</strong></div>`).join('');
    if(note)note.textContent=`Loaded ${visible.length} mapped reagent/test rows. Stock and costing tables use the existing inventory_test_equivalent_stock view.`;
    // Reconciliation is supplemental; it must not block stock/costing display.
    db.from('inventory_closing_reconciliations')
      .select('id,branch_id,item_id,stock_date,system_qty,physical_qty,variance_qty,explanation,status,inventory_items(item_name)')
      .eq('status','pending').order('created_at',{ascending:true}).limit(500)
      .then(({data,error})=>{
        if(error){console.warn('Reconciliation queue unavailable:',error.message);if($('inventoryReconRows'))$('inventoryReconRows').innerHTML=`<p class="inventory-empty">Reconciliation queue unavailable: ${esc(error.message)}</p>`;return;}
        const recons=data||[];window.inventoryPendingReconciliations=recons.length;inventoryPendingReconRows=recons;inventoryReconPage=0;renderInventoryReconciliationQueue();
        if($('inventoryCostingKpis')){
          const cards=$('inventoryCostingKpis').querySelectorAll('.inventory-costing-kpi strong');
          if(cards[3])cards[3].textContent=String(recons.length);
        }
        renderInventoryControlCentre();
      }).catch(error=>console.warn('Reconciliation queue request failed:',error));
    // Usage history is independent too; a missing usage query must not block stock tables.
    const usageSince=new Date();usageSince.setDate(usageSince.getDate()-90);const usageFrom=usageSince.toISOString().slice(0,10);
    db.from('inventory_movements')
      .select('branch_id,item_id,movement_type,quantity,movement_date')
      .eq('movement_type','consumption').gte('movement_date',usageFrom)
      .order('movement_date',{ascending:false}).limit(5000)
      .then(({data,error})=>{
        inventoryReorderConsumptionRows=error?[]:(data||[]);
        try{renderInventoryReorderPlanner();}catch(plannerError){
          console.error('Reorder planner refresh error:',plannerError);
          if($('inventoryReorderRows'))$('inventoryReorderRows').innerHTML=`<tr><td colspan="9">Reorder planner display error: ${esc(plannerError.message||plannerError)}</td></tr>`;
        }
        if(error&&$('inventoryReorderNote'))$('inventoryReorderNote').textContent='Consumption history unavailable: '+error.message+'. Recommendations will use configured minimum/reorder settings only.';
      }).catch(error=>{
        inventoryReorderConsumptionRows=[];try{renderInventoryReorderPlanner();}catch(_){}
        if($('inventoryReorderNote'))$('inventoryReorderNote').textContent='Consumption history unavailable. Recommendations use configured minimum/reorder settings only.';
      });
    void loadInventoryConsumptionAudit();
  }catch(error){
    console.error('Inventory costing load error:',error);
    const message=error?.message||String(error);
    if(note)note.textContent='Inventory data unavailable: '+message;
    ['inventoryStockLedgerRows','inventoryCostingRows','inventoryReorderRows'].forEach(id=>{
      const el=$(id);if(el)el.innerHTML=`<tr><td colspan="9">Unable to load inventory data: ${esc(message)}</td></tr>`;
    });
    if($('inventoryStockLedgerResultInfo'))$('inventoryStockLedgerResultInfo').textContent='Inventory data unavailable';
    if($('inventoryCostingPageInfo'))$('inventoryCostingPageInfo').textContent='Inventory data unavailable';
  }
}
function renderInventoryReorderPlanner(){
  if(!$('inventoryReorderRows'))return;
  const lookback=Math.max(1,Number($('inventoryReorderLookback')?.value||30));
  const coverage=Math.max(1,Number($('inventoryReorderCoverage')?.value||14));
  const q=String($('inventoryReorderSearch')?.value||'').trim().toLowerCase();
  const filter=$('inventoryReorderFilter')?.value||'all';
  const since=new Date();since.setDate(since.getDate()-lookback);const from=since.toISOString().slice(0,10);
  const consumptionMap=new Map();
  for(const m of inventoryReorderConsumptionRows||[]){
    if(String(m.movement_date||'').slice(0,10)<from)continue;
    const key=`${m.branch_id}:${m.item_id}`;
    consumptionMap.set(key,(consumptionMap.get(key)||0)+Math.abs(Number(m.quantity||0)));
  }
  const all=inventoryStockLedgerRows.map(r=>{
    const key=`${r.branch_id}:${r.item_id}`,used=consumptionMap.get(key)||0;
    const avg=used/lookback,coverageNeed=avg*coverage;
    const gap=Math.max(0,Number(r.min_stock||0)+coverageNeed-Number(r.available||0));
    const configured=Number(r.reorder_qty||0);
    let suggested=0,basis='Stock above target';
    if(avg>0){suggested=Math.max(gap,Number(r.available||0)<=Number(r.min_stock||0)?configured:0);basis='Recorded consumption + minimum stock';}
    else if(Number(r.available||0)<=Number(r.min_stock||0)&&configured>0){suggested=configured;basis='Configured reorder qty · no recent usage';}
    else if(Number(r.available||0)<=Number(r.min_stock||0)){suggested=Math.max(0,Number(r.min_stock||0)-Number(r.available||0));basis='Minimum-stock gap · no recent usage';}
    else basis='No recent consumption';
    const status=suggested>0?'order':(avg===0?'no-usage':(Number(r.min_stock||0)>0?'review':'no-usage'));
    return {...r,used,avg,coverage_need:coverageNeed,suggested,basis,status,estimated_cost:r.unit_cost!==null?suggested*Number(r.unit_cost):null};
  }).filter(r=>[inventoryBranchName(r.branch_id),r.item_name].some(v=>String(v||'').toLowerCase().includes(q)))
    .filter(r=>filter==='all'||(filter==='order'?r.status==='order':filter==='review'?r.status==='review':r.status==='no-usage'))
    .sort((a,b)=>b.suggested-a.suggested||a.available-b.available||inventoryBranchName(a.branch_id).localeCompare(inventoryBranchName(b.branch_id)));
  const orders=all.filter(r=>r.status==='order'),review=all.filter(r=>r.status==='review'),noUsage=all.filter(r=>r.status==='no-usage');
  const totalEstimate=orders.reduce((sum,r)=>sum+(r.estimated_cost||0),0);
  const kpis=$('inventoryReorderKpis');
  if(kpis)kpis.innerHTML=[['Order suggestions',orders.length],['Review settings',review.length],['No recent usage',noUsage.length],['Estimated order value',`₹${totalEstimate.toLocaleString('en-IN',{maximumFractionDigits:2})}`]].map(([l,v])=>`<div class="inventory-costing-kpi"><span>${esc(l)}</span><strong>${esc(v)}</strong></div>`).join('');
  const size=Number($('inventoryReorderPageSize')?.value||10),pages=Math.max(1,Math.ceil(all.length/size));
  inventoryReorderPage=Math.min(inventoryReorderPage,pages-1);
  const start=inventoryReorderPage*size,shown=all.slice(start,start+size);
  const body=$('inventoryReorderRows');
  if(body)body.innerHTML=shown.map(r=>`<tr><td>${esc(inventoryBranchName(r.branch_id))}</td><td><strong>${esc(r.item_name)}</strong></td><td>${inventoryFmtQty(r.available)} ${esc(inventoryUnitLabel(r.unit))}</td><td>${inventoryFmtQty(r.avg)} ${esc(inventoryUnitLabel(r.unit))}/day</td><td>${inventoryFmtQty(r.min_stock)} ${esc(inventoryUnitLabel(r.unit))}</td><td>${inventoryFmtQty(r.coverage_need)} ${esc(inventoryUnitLabel(r.unit))}</td><td><strong>${inventoryFmtQty(r.suggested)} ${esc(inventoryUnitLabel(r.unit))}</strong></td><td>${r.estimated_cost===null?'Cost unavailable':`₹${r.estimated_cost.toLocaleString('en-IN',{maximumFractionDigits:2})}`}</td><td><span class="inventory-stock-status ${r.status==='order'?'low':r.status==='review'?'pending':'ok'}">${esc(r.basis)}</span></td></tr>`).join('')||'<tr><td colspan="9">No recommendations match the current search and filter.</td></tr>';
  if($('inventoryReorderPageInfo'))$('inventoryReorderPageInfo').textContent=all.length?`Showing ${start+1}–${Math.min(start+size,all.length)} of ${all.length} recommendations`:'Showing 0 recommendations';
  if($('inventoryReorderPrev'))$('inventoryReorderPrev').disabled=inventoryReorderPage===0;
  if($('inventoryReorderNext'))$('inventoryReorderNext').disabled=inventoryReorderPage>=pages-1;
  const note=$('inventoryReorderNote');
  if(note)note.textContent=`Planning only: average daily use is calculated from recorded consumption movements over the selected ${lookback}-day lookback; target coverage is ${coverage} days plus the configured minimum stock. Suggestions are not purchase orders. Review unit, supplier pack size and physical stock, then use the existing procurement request / approval process. ${inventoryReorderConsumptionRows.length>=10000?'Usage history reached the 10,000-row query limit; results may be incomplete.':''}`;
}

function renderInventoryReconciliationQueue(){
  const host=$('inventoryReconRows');if(!host)return;
  const q=String($('inventoryReconSearch')?.value||'').trim().toLowerCase();
  const rows=(inventoryPendingReconRows||[]).filter(r=>[
    inventoryBranchName(r.branch_id),r.inventory_items?.item_name,r.stock_date,r.explanation
  ].some(v=>String(v||'').toLowerCase().includes(q)));
  const size=Number($('inventoryReconPageSize')?.value||10),pages=Math.max(1,Math.ceil(rows.length/size));
  inventoryReconPage=Math.min(inventoryReconPage,pages-1);
  const start=inventoryReconPage*size,shown=rows.slice(start,start+size);
  host.innerHTML=shown.map(r=>`<div class="inventory-recon-row"><div><strong>${esc(inventoryBranchName(r.branch_id))} · ${esc(r.inventory_items?.item_name||'Inventory item')}</strong><small>${esc(r.stock_date)} · System ${inventoryFmtQty(r.system_qty)} · Physical ${inventoryFmtQty(r.physical_qty)} · Variance ${inventoryFmtQty(r.variance_qty)}</small><small>${esc(r.explanation||'No explanation supplied')}</small></div><div class="inventory-recon-actions"><button type="button" data-recon-review="approved" data-recon-id="${r.id}">Approve</button><button type="button" class="secondary" data-recon-review="rejected" data-recon-id="${r.id}">Reject</button></div></div>`).join('')||'<p class="inventory-empty">No pending physical reconciliations match this search.</p>';
  const pager=$('inventoryReconPagination');
  if(pager)pager.innerHTML=`<span>Showing ${rows.length?start+1:0}–${Math.min(start+size,rows.length)} of ${rows.length} pending · oldest first</span><div><button type="button" class="secondary" data-recon-page="-1" ${inventoryReconPage===0?'disabled':''}>Previous</button><button type="button" class="secondary" data-recon-page="1" ${inventoryReconPage>=pages-1?'disabled':''}>Next</button></div>`;
}

let inventoryConsumptionAuditRows=[];
async function loadInventoryConsumptionAudit(){
  if(!db||!inventoryManager())return;
  const body=$('inventoryConsumptionRows');if(body)body.innerHTML='<tr><td colspan="7">Loading consumption audit…</td></tr>';
  const days=Number($('inventoryConsumptionDays')?.value||30),since=new Date();since.setDate(since.getDate()-days);const from=since.toISOString().slice(0,10);
  const countsRes=await db.from('inventory_daily_test_counts').select('id,branch_id,count_date').gte('count_date',from).order('count_date',{ascending:false}).limit(1000);
  if(countsRes.error){if(body)body.innerHTML=`<tr><td colspan="7">Audit unavailable: ${esc(countsRes.error.message)}</td></tr>`;return;}
  const counts=countsRes.data||[],countIds=counts.map(x=>x.id);if(!countIds.length){inventoryConsumptionAuditRows=[];renderInventoryConsumptionAudit();return;}
  const linesRes=await db.from('inventory_daily_test_count_lines').select('id,count_id,test_id,test_name_snapshot,tests_performed').in('count_id',countIds).limit(5000);
  if(linesRes.error){if(body)body.innerHTML=`<tr><td colspan="7">Count details unavailable: ${esc(linesRes.error.message)}</td></tr>`;return;}
  const lines=linesRes.data||[],lineIds=lines.map(x=>x.id);let consumption=[];
  if(lineIds.length){const cRes=await db.from('inventory_daily_test_consumption').select('id,count_line_id,item_id,item_name_snapshot,quantity_per_test,total_quantity,unit').in('count_line_id',lineIds).limit(10000);if(cRes.error){if(body)body.innerHTML=`<tr><td colspan="7">Reagent deductions unavailable: ${esc(cRes.error.message)}</td></tr>`;return;}consumption=cRes.data||[];}
  const countMap=new Map(counts.map(x=>[String(x.id),x])),lineMap=new Map(lines.map(x=>[String(x.id),x]));
  const costRes=await db.from('inventory_weighted_average_cost').select('branch_id,item_id,weighted_avg_cost_per_base_unit').limit(5000);const costs=costRes.error?[]:(costRes.data||[]);const costMap=new Map(costs.map(x=>[`${x.branch_id}:${x.item_id}`,Number(x.weighted_avg_cost_per_base_unit||0)]));
  inventoryConsumptionAuditRows=consumption.map(c=>{const line=lineMap.get(String(c.count_line_id));const count=line?countMap.get(String(line.count_id)):null;if(!line||!count)return null;const costKey=`${count.branch_id}:${c.item_id}`,hasCost=costMap.has(costKey),unitCost=costMap.get(costKey);return {date:count.count_date,branch_id:count.branch_id,test:line.test_name_snapshot||`Test ${line.test_id}`,tests:Number(line.tests_performed||0),item:c.item_name_snapshot||`Item ${c.item_id}`,quantity:Number(c.total_quantity||0),unit:c.unit||'',cost:hasCost?unitCost*Number(c.total_quantity||0):null};}).filter(Boolean);
  renderInventoryConsumptionAudit();renderInventoryFinancialIntelligence();
}
function renderInventoryConsumptionAudit(){
  const q=String($('inventoryConsumptionSearch')?.value||'').trim().toLowerCase();const rows=inventoryConsumptionAuditRows.filter(r=>[inventoryBranchName(r.branch_id),r.test,r.item,r.date].some(v=>String(v||'').toLowerCase().includes(q)));
  const totalQty=rows.reduce((a,r)=>a+r.quantity,0),priced=rows.filter(r=>r.cost!==null),totalCost=priced.reduce((a,r)=>a+r.cost,0),uniqueTests=new Set(rows.map(r=>`${r.branch_id}:${r.date}:${r.test}`)).size;
  if($('inventoryConsumptionKpis'))$('inventoryConsumptionKpis').innerHTML=[['Reagent deduction rows',rows.length],['Test/date combinations',uniqueTests],['Total reagent quantity',inventoryFmtQty(totalQty)],['Priced deduction rows',`${priced.length} / ${rows.length}`],['Estimated reagent cost',priced.length?`₹${totalCost.toLocaleString('en-IN',{maximumFractionDigits:2})}`:'Not available']].map(([l,v])=>`<div class="inventory-costing-kpi"><span>${esc(l)}</span><strong>${esc(v)}</strong></div>`).join('');
  renderInventoryFinancialIntelligence();
  const body=$('inventoryConsumptionRows');if(body)body.innerHTML=rows.slice(0,500).map(r=>`<tr><td>${esc(r.date)}</td><td>${esc(inventoryBranchName(r.branch_id))}</td><td>${esc(r.test)}</td><td>${inventoryFmtQty(r.tests)}</td><td>${esc(r.item)}</td><td>${inventoryFmtQty(r.quantity)} ${esc(inventoryUnitLabel(r.unit))}</td><td>${r.cost===null?'Cost unavailable':`₹${r.cost.toLocaleString('en-IN',{maximumFractionDigits:2})}`}</td></tr>`).join('')||'<tr><td colspan="7">No consumption records found for this period.</td></tr>';
}

function renderInventoryFinancialIntelligence(){
  const host=$('inventoryFinancialRows');if(!host)return;
  const stockRows=inventoryStockLedgerRows||[], consumption=inventoryConsumptionAuditRows||[];
  const byBranch=new Map();
  const ensure=id=>{const key=String(id);if(!byBranch.has(key)){const b=branches.find(x=>String(x.id)===key)||{};byBranch.set(key,{branch_id:id,network:b.network||'—',stockRows:0,valuedRows:0,unvaluedRows:0,stockValue:0,pricedConsumption:0,consumptionRows:0,consumptionCost:0});}return byBranch.get(key);};
  for(const r of stockRows){const x=ensure(r.branch_id);x.stockRows++;if(r.stock_value!==null&&Number.isFinite(Number(r.stock_value))){x.valuedRows++;x.stockValue+=Number(r.stock_value);}else x.unvaluedRows++;}
  for(const r of consumption){const x=ensure(r.branch_id);x.consumptionRows++;if(r.cost!==null&&Number.isFinite(Number(r.cost))){x.pricedConsumption++;x.consumptionCost+=Number(r.cost);}}
  const list=[...byBranch.values()].sort((a,b)=>inventoryBranchName(a.branch_id).localeCompare(inventoryBranchName(b.branch_id)));
  const totalStock=list.reduce((a,x)=>a+x.stockValue,0),valued=list.reduce((a,x)=>a+x.valuedRows,0),unvalued=list.reduce((a,x)=>a+x.unvaluedRows,0),priced=list.reduce((a,x)=>a+x.pricedConsumption,0),deductions=list.reduce((a,x)=>a+x.consumptionRows,0),consCost=list.reduce((a,x)=>a+x.consumptionCost,0);
  const money=v=>`₹${Number(v||0).toLocaleString('en-IN',{maximumFractionDigits:2})}`;
  if($('inventoryFinancialKpis'))$('inventoryFinancialKpis').innerHTML=[['Valued closing stock',valued?money(totalStock):'Not available'],['Valued reagent rows',`${valued} / ${valued+unvalued}`],['Priced consumption rows',`${priced} / ${deductions}`],['Estimated consumption cost',priced?money(consCost):'Not available']].map(([l,v])=>`<div class="inventory-costing-kpi"><span>${esc(l)}</span><strong>${esc(v)}</strong></div>`).join('');
  host.innerHTML=list.map(x=>`<tr><td>${esc(inventoryBranchName(x.branch_id))}</td><td>${esc(x.network)}</td><td>${x.valuedRows?money(x.stockValue):'Not available'}</td><td>${x.unvaluedRows}</td><td>${x.pricedConsumption} / ${x.consumptionRows}</td><td>${x.pricedConsumption?money(x.consumptionCost):'Not available'}</td><td>${x.stockRows?`${Math.round(x.valuedRows/x.stockRows*100)}% stock`:'—'} · ${x.consumptionRows?`${Math.round(x.pricedConsumption/x.consumptionRows*100)}% usage`:'—'}</td></tr>`).join('')||'<tr><td colspan="7">No branch financial data available for the selected inventory scope.</td></tr>';
  const note=$('inventoryFinancialNote');if(note)note.textContent=`Read-only summary across ${list.length} branches. ${unvalued} stock rows and ${deductions-priced} consumption rows have no approved weighted-average cost, so they are excluded from valuation totals rather than treated as ₹0.`;
}

async function loadInventoryModule(){if(!db||!profile)return;inventorySetMessage('Loading inventory…',true);try{
const [itemsRes,assignRes,entryRes,requestRes,movementRes,testsRes,mappingsRes,testStockRes,invoiceRes,countRes]=await Promise.all([
db.from('inventory_items').select('id,item_name,category,unit,active,consumption_per_test,purchase_unit,purchase_to_base_factor').eq('active',true).order('item_name'),
db.from('inventory_branch_assignments').select('id,branch_id,item_id,min_stock,reorder_qty,reporting_frequency_days,active,inventory_items(id,item_name,category,unit,consumption_per_test)').eq('active',true),
db.from('inventory_stock_entries').select('id,branch_id,stock_date,submitted_at,inventory_stock_entry_lines(assignment_id,quantity,unit)').order('stock_date',{ascending:false}).limit(250),
db.from('inventory_purchase_requests').select('id,branch_id,status,notes,created_at,inventory_purchase_request_lines(id,item_id,requested_qty,approved_qty,received_qty,unit,inventory_items(item_name))').order('created_at',{ascending:false}).limit(100),
db.from('inventory_movements').select('id,branch_id,item_id,movement_type,quantity,movement_date,reference,remarks,inventory_items(item_name,unit)').order('movement_date',{ascending:false}).limit(1000),
db.from('b2b_tests').select('id,test_name,active').eq('active',true).order('test_name'),
db.from('inventory_test_item_mappings').select('id,branch_id,test_id,item_id,quantity_per_test,unit,active,b2b_tests(test_name),inventory_items(item_name,unit)').not('branch_id','is',null).order('branch_id').order('test_id'),
db.from('inventory_test_equivalent_stock').select('branch_id,item_id,test_id,current_base_qty,remaining_test_equivalent_units,stock_unit,quantity_per_test').eq('branch_id',Number(profile?.branch_id||0)).limit(2000),
db.from('inventory_purchase_invoices').select('id,branch_id,supplier_name,invoice_number,invoice_date,bill_path,remarks,subtotal,tax_total,grand_total,status,created_at,stock_posted_at,inventory_purchase_invoice_lines(id,item_id,requested_item_name,requested_category,requested_base_unit,quantity,rate,tax_percent,line_total,purchase_unit,purchase_to_base_factor,inventory_items(item_name,unit))').order('created_at',{ascending:false}).limit(150),
(inventoryManager()?Promise.resolve({data:null,error:null}):db.from('inventory_daily_test_counts').select('id,branch_id,count_date,inventory_daily_test_count_lines(id,test_id,test_name_snapshot,tests_performed)').eq('branch_id',Number(profile?.branch_id||0)).eq('count_date',$('inventoryAsOfDate')?.value||today).maybeSingle())
]);
for(const [name,res] of [['items',itemsRes],['assignments',assignRes],['closing entries',entryRes],['purchase requests',requestRes],['movements',movementRes],['B2B tests',testsRes],['test mappings',mappingsRes],['test stock',testStockRes],['purchase invoices',invoiceRes],['daily test counts',countRes]])if(res.error)throw new Error(`${name}: ${res.error.message}`);
inventoryItemsCache=itemsRes.data||[];inventoryAssignmentsCache=assignRes.data||[];inventoryEntriesCache=entryRes.data||[];inventoryRequestsCache=requestRes.data||[];inventoryMovementsCache=movementRes.data||[];inventoryTestsCache=testsRes.data||[];inventoryTestMappingsCache=mappingsRes.data||[];inventoryTestStockCache=testStockRes.data||[];inventoryInvoiceCache=invoiceRes.data||[];inventoryDailyCountCache=countRes.data||null;
if(inventoryManager()) await loadInventoryOpeningStock();
if(!inventoryManager()){inventoryAssignmentsCache=inventoryAssignmentsCache.filter(a=>String(a.branch_id)===String(profile.branch_id));inventoryEntriesCache=inventoryEntriesCache.filter(e=>String(e.branch_id)===String(profile.branch_id));inventoryRequestsCache=inventoryRequestsCache.filter(r=>String(r.branch_id)===String(profile.branch_id));inventoryInvoiceCache=inventoryInvoiceCache.filter(r=>String(r.branch_id)===String(profile.branch_id));inventoryMovementsCache=inventoryMovementsCache.filter(m=>String(m.branch_id)===String(profile.branch_id));}
renderInventoryKpis();renderInventoryTestMappings();renderInventoryStaff();renderSupplierInvoiceLists();if(inventoryManager())renderInventoryManagement();if(inventoryManager()){ensureInventoryCostingPanel();void loadInventoryCosting();}
const branchOpts=branches.map(b=>({id:b.id,branch_name:`${b.network} — ${b.branch_name}`}));inventoryFillSelect('inventoryAssignBranch',branchOpts,b=>b.branch_name,'Select branch');inventoryFillSelect('inventoryMovementBranch',branchOpts,b=>b.branch_name,'Select branch');inventoryFillSelect('inventoryBranchFilter',branchOpts,b=>b.branch_name,'All branches');inventoryFillSelect('inventoryAssignItem',inventoryItemsCache,i=>`${i.item_name} · ${i.category} · ${inventoryUnitLabel(i.unit)}`,'Select item');inventoryFillSelect('inventoryMapBranch',branchOpts,b=>b.branch_name,'Select branch');inventoryFillSelect('inventoryMapTest',inventoryTestsCache,t=>t.test_name,'Select B2B test');if($('inventoryMapReagentRows')&&!$('inventoryMapReagentRows').children.length)addInventoryMapReagentRow();inventoryFillSelect('inventoryMovementItem',inventoryItemsCache,i=>`${i.item_name} · ${inventoryUnitLabel(i.unit)}`,'Select item');
const staffPanel=$('inventoryStaffPanel'),managerPanel=$('inventoryManagementPanel');staffPanel?.classList.toggle('hidden',inventoryManager());managerPanel?.classList.toggle('hidden',!inventoryManager());$('inventoryBranchFilterWrap')?.classList.toggle('hidden',!inventoryManager());
if($('inventoryStaffHistory')){$('inventoryStaffHistory').innerHTML=inventoryEntriesCache.slice(0,8).map(e=>`<div class="inventory-history-row"><span><strong>${esc(e.stock_date)}</strong><br><small>${(e.inventory_stock_entry_lines||[]).length} item quantities submitted</small></span><span class="inventory-status-pill received">Submitted</span></div>`).join('')||'<p class="inventory-empty">No closing stock history yet.</p>';}
if($('inventoryStaffRequests')){$('inventoryStaffRequests').innerHTML=inventoryRequestsCache.slice(0,8).map(r=>`<div class="inventory-history-row"><span><strong>${esc(inventoryDate(r.created_at))} · ${esc(r.inventory_purchase_request_lines?.length||0)} item(s)</strong><br><small>${esc(r.notes||'Procurement request')}</small></span><span class="inventory-status-pill ${esc(r.status)}">${esc(r.status)}</span></div>`).join('')||'<p class="inventory-empty">No procurement requests yet.</p>'; }
inventorySetMessage('Inventory data loaded successfully.',true);if(inventoryManager())void loadInventoryCostReadiness();
}catch(error){console.error('Inventory load error:',error);inventorySetMessage(`Could not load inventory: ${error.message||error}`);}}
function resetInventoryItemForm(){inventoryEditingItemId=null;$('inventoryItemForm')?.reset();$('inventoryItemForm')?.classList.add('hidden');if($('inventoryItemConsumption'))$('inventoryItemConsumption').value='0';if($('inventoryItemPurchaseUnit'))$('inventoryItemPurchaseUnit').value='';if($('inventoryItemPurchaseFactor'))$('inventoryItemPurchaseFactor').value='1';if($('inventoryItemSubmitButton'))$('inventoryItemSubmitButton').textContent='Add item';$('inventoryItemCancel')?.classList.add('hidden');if($('inventoryItemUnit'))$('inventoryItemUnit').disabled=false;}
function handleInventoryItemAction(event){const button=event.target.closest('[data-inventory-item-action="edit"]');if(!button)return;const item=inventoryItemsCache.find(x=>String(x.id)===String(button.dataset.itemId));if(!item)return;inventoryEditingItemId=String(item.id);$('inventoryItemName').value=item.item_name||'';$('inventoryItemCategory').value=item.category||'reagent';$('inventoryItemUnit').value=item.unit||'ml';$('inventoryItemConsumption').value=Number(item.consumption_per_test||0);if($('inventoryItemPurchaseUnit'))$('inventoryItemPurchaseUnit').value=item.purchase_unit||'';if($('inventoryItemPurchaseFactor'))$('inventoryItemPurchaseFactor').value=Number(item.purchase_to_base_factor||0);const hasAssignments=inventoryAssignmentsCache.some(a=>String(a.item_id)===String(item.id));$('inventoryItemUnit').disabled=false;$('inventoryItemSubmitButton').textContent='Update item';$('inventoryItemCancel')?.classList.remove('hidden');$('inventoryItemForm')?.classList.remove('hidden');$('inventoryItemForm')?.scrollIntoView({behavior:'smooth',block:'center'});inventorySetMessage(hasAssignments?'Base unit can be changed using controlled conversion. You will be asked for the number of new base units equal to 1 current base unit.':'Editing existing inventory item.');}
async function loadInventoryOpeningStock(){
  const host=$('inventoryOpeningRows'), message=$('inventoryOpeningMessage');
  if(!host||!inventoryManager()) return;
  if(message) message.textContent='Loading latest physical submissions and opening batches…';
  try{
    const [batchRes,lineRes,cutoverRes]=await Promise.all([
      db.from('inventory_opening_stock_batches').select('*').order('created_at',{ascending:false}),
      db.from('inventory_opening_stock_lines').select('*'),
      db.from('inventory_branch_stock_cutovers').select('*')
    ]);
    for(const [label,res] of [['opening batches',batchRes],['opening lines',lineRes],['branch cutovers',cutoverRes]]) if(res.error) throw new Error(`${label}: ${res.error.message}`);
    inventoryOpeningBatchesCache=batchRes.data||[];
    inventoryOpeningLinesCache=lineRes.data||[];
    inventoryCutoversCache=cutoverRes.data||[];
    renderInventoryOpeningStock();
    if(message) message.textContent='Latest physical submissions loaded. No stock is posted by this screen until a separate management approval step.';
  }catch(error){
    console.error('Opening stock load error:',error);
    if(message) message.textContent=`Could not load opening-stock review: ${error.message||error}`;
    if(host) host.innerHTML='<tr><td colspan="8">Opening-stock data could not be loaded. Check table access and refresh.</td></tr>';
  }
}
function renderInventoryOpeningStock(){
  const host=$('inventoryOpeningRows'),details=$('inventoryOpeningDetails'); if(!host)return;
  const latestByBranch=new Map();
  for(const entry of (inventoryEntriesCache||[])){
    const branch=branches.find(b=>String(b.id)===String(entry.branch_id));
    if(!branch||!INVENTORY_OPENING_BRANCHES.includes(branch.branch_name)) continue;
    const current=latestByBranch.get(String(entry.branch_id));
    const stamp=String(entry.submitted_at||entry.stock_date||'');
    const oldStamp=String(current?.submitted_at||current?.stock_date||'');
    if(!current||stamp>oldStamp) latestByBranch.set(String(entry.branch_id),entry);
  }
  const detailParts=[];
  const rows=INVENTORY_OPENING_BRANCHES.map(branchName=>{
    const branch=branches.find(b=>b.branch_name===branchName);
    if(!branch) return `<tr><td>${esc(branchName)}</td><td colspan="7">Branch not found in active branch list.</td></tr>`;
    const entry=latestByBranch.get(String(branch.id));
    if(!entry) return `<tr><td><strong>${esc(branchName)}</strong></td><td colspan="7">No physical stock submission found in the loaded history.</td></tr>`;
    const lines=entry.inventory_stock_entry_lines||[];
    const zero=lines.filter(l=>Number(l.quantity)===0).length;
    const deferred=lines.filter(l=>String(l.unit||'').toLowerCase()==='tests').length;
    const activeAssignments=inventoryAssignmentsCache.filter(a=>String(a.branch_id)===String(branch.id)&&a.active!==false);
    const submittedIds=new Set(lines.map(l=>String(l.assignment_id)));
    const missing=activeAssignments.filter(a=>!submittedIds.has(String(a.id))).length;
    const coverage=activeAssignments.length?`${activeAssignments.length-missing}/${activeAssignments.length}`:'No active assignments loaded';
    const batch=inventoryOpeningBatchesCache.find(b=>String(b.source_stock_entry_id)===String(entry.id));
    const cutover=inventoryCutoversCache.find(c=>String(c.branch_id)===String(branch.id));
    const canPrepare=!batch&&!cutover&&activeAssignments.length>0&&missing===0&&lines.length===activeAssignments.length;
    const status=batch?.status|| (cutover?'Cutover already recorded':'Not prepared');
    const action=batch?(batch.status==='pending'?`<button type="button" class="inventory-opening-approve" data-opening-approve="${esc(batch.id)}" data-opening-branch="${esc(branchName)}" data-opening-zero="${zero}" data-opening-tests="${deferred}" data-opening-lines="${lines.length}">Review &amp; approve</button>`:`<span class="inventory-opening-muted">${esc(batch.status)}</span>`):cutover?'<span class="inventory-opening-muted">Already cut over</span>':canPrepare?`<button type="button" data-opening-prepare="${esc(entry.id)}" data-opening-branch="${esc(branchName)}">Prepare batch</button>`:`<span class="inventory-opening-muted">Resolve coverage first</span>`;
    const lineRows=lines.map(l=>{
      const assignment=activeAssignments.find(a=>String(a.id)===String(l.assignment_id));
      const item=assignment?.inventory_items||inventoryItemsCache.find(i=>String(i.id)===String(assignment?.item_id))||{};
      const unit=String(l.unit||item.unit||'');
      const state=Number(l.quantity)===0?'Zero quantity · verify':unit.toLowerCase()==='tests'?'Deferred · tests':'Physical quantity';
      return `<tr><td>${esc(item.item_name||`Assignment ${l.assignment_id}`)}</td><td>${inventoryFmtQty(l.quantity)}</td><td>${esc(inventoryUnitLabel(unit))}</td><td>${esc(state)}</td></tr>`;
    }).join('');
    detailParts.push(`<details class="inventory-opening-branch-detail"><summary>${esc(branchName)} · ${lines.length} source lines · ${esc(status)}</summary><div class="inventory-table-wrap"><table class="inventory-table"><thead><tr><th>Inventory item</th><th>Physical qty</th><th>Unit</th><th>Preparation treatment</th></tr></thead><tbody>${lineRows||'<tr><td colspan="4">No source lines found.</td></tr>'}</tbody></table></div></details>`);
    return `<tr><td><strong>${esc(branchName)}</strong></td><td>${esc(inventoryDate(entry.stock_date))}<small class="inventory-register-sub">Submitted ${esc(inventoryDate(entry.submitted_at))}</small></td><td>${lines.length}</td><td>${zero}</td><td>${deferred}</td><td>${esc(coverage)}${missing?`<small class="inventory-register-sub">${missing} missing</small>`:''}</td><td><span class="inventory-status-pill ${batch?'approved':cutover?'pending':'pending'}">${esc(status)}</span></td><td>${action}</td></tr>`;
  });
  host.innerHTML=rows.join('');
  if(details) details.innerHTML=detailParts.join('');
}
async function handleInventoryOpeningAction(event){
  const approveButton=event.target.closest('[data-opening-approve]');
  if(approveButton){
    if(!inventoryManager()){inventorySetMessage('Only Admin / Management can approve opening stock.');return;}
    const batchId=approveButton.dataset.openingApprove,branchName=approveButton.dataset.openingBranch;
    const zero=Number(approveButton.dataset.openingZero||0),tests=Number(approveButton.dataset.openingTests||0),lines=Number(approveButton.dataset.openingLines||0);
    const phrase=prompt(`FINAL MANAGEMENT REVIEW — ${branchName}\n\n${lines} physical lines\n${zero} zero-quantity lines (will be retained without movements)\n${tests} Tests lines (will remain deferred)\n\nType APPROVE ${branchName.toUpperCase()} to confirm you reviewed these quantities:`,'');
    if(phrase!==`APPROVE ${branchName.toUpperCase()}`){inventorySetMessage('Approval cancelled. No stock was posted.');return;}
    const notes=prompt('Enter management review notes (minimum 10 characters):','Physical opening stock verified against branch submission.');
    if(!notes||notes.trim().length<10){inventorySetMessage('Approval cancelled. Management notes of at least 10 characters are required.');return;}
    if(!confirm(`Approve opening stock for ${branchName}? This posts positive ml/nos quantities, retains zero lines without movements, and defers Tests quantities.`))return;
    approveButton.disabled=true;
    const {data,error}=await db.rpc('inventory_approve_opening_stock',{p_batch_id:batchId,p_notes:notes.trim()});
    approveButton.disabled=false;
    if(error){inventorySetMessage(`Could not approve ${branchName}: ${error.message}`);return;}
    await loadInventoryOpeningStock();
    inventorySetMessage(`Opening stock approved for ${branchName}. ${Number(data)||0} positive stock movements posted. Zero quantities retained and Tests quantities deferred.`,true);
    return;
  }
  const button=event.target.closest('[data-opening-prepare]'); if(!button)return;
  if(!inventoryManager()){inventorySetMessage('Only Admin / Management can prepare opening stock.');return;}
  const sourceId=button.dataset.openingPrepare,branchName=button.dataset.openingBranch;
  if(!sourceId||!confirm(`Prepare a pending opening-stock batch for ${branchName}? This does not post stock movements.`))return;
  button.disabled=true;
  const {data,error}=await db.rpc('inventory_prepare_opening_stock',{p_source_stock_entry_id:sourceId});
  button.disabled=false;
  if(error){inventorySetMessage(`Could not prepare ${branchName}: ${error.message}`);return;}
  await loadInventoryOpeningStock();
  inventorySetMessage(`Opening-stock batch prepared for ${branchName}. Batch ID: ${data}. No stock movement has been posted.`,true);
}

async function saveInventoryItem(event){
  event.preventDefault();
  if(!inventoryManager())return;
  const payload={
    item_name:$('inventoryItemName').value.trim(),
    category:$('inventoryItemCategory').value,
    consumption_per_test:Number($('inventoryItemConsumption').value||0),
    purchase_unit:String($('inventoryItemPurchaseUnit')?.value||'').trim()||null,
    purchase_to_base_factor:Number($('inventoryItemPurchaseFactor')?.value||1)
  };
  if(!payload.item_name){inventorySetMessage('Enter an inventory item name.');return;}
  if(!Number.isFinite(payload.consumption_per_test)||payload.consumption_per_test<0){inventorySetMessage('Enter a valid non-negative consumption per test.');return;}
  if(!Number.isFinite(payload.purchase_to_base_factor)||payload.purchase_to_base_factor<=0){inventorySetMessage('Enter a valid positive base-unit conversion.');return;}

  const wasEditing=Boolean(inventoryEditingItemId);
  let mappingIdsToSync=[];
  let previousMappingQty=null;
  let previousMappingUnit=null;
  let oldItemPayload=null;
  let result;

  if(inventoryEditingItemId){
    const item=inventoryItemsCache.find(x=>String(x.id)===String(inventoryEditingItemId));
    if(!item){inventorySetMessage('Could not find this inventory item. Refresh and try again.');return;}
    const oldUnit=String(item.unit||'');
    const newUnit=String($('inventoryItemUnit').value||'');
    const oldConsumption=Number(item.consumption_per_test||0);
    const consumptionChanged=Math.abs(oldConsumption-payload.consumption_per_test)>0.0000001;
    const unitChanged=oldUnit.toLowerCase()!==newUnit.toLowerCase();

    if(unitChanged){
      const factorRaw=prompt(`Controlled base-unit conversion for ${item.item_name||'this item'}\nCurrent unit: ${oldUnit}\nNew unit: ${newUnit}\n\nHow many ${newUnit} equal 1 ${oldUnit}?\nExample: if 1 current stock unit represents one 80 ml bottle, enter 80.`);
      if(factorRaw===null)return;
      const factor=Number(factorRaw);
      if(!Number.isFinite(factor)||factor<=0){inventorySetMessage('Enter a valid positive conversion factor. No changes were made.');return;}
      const confirmed=confirm(`Convert ${item.item_name||'item'} from ${oldUnit} to ${newUnit}?\n\n1 ${oldUnit} = ${factor} ${newUnit}\nExisting stock, movements, cost batches and reagent mappings will be converted. Historical invoice values will remain unchanged.`);
      if(!confirmed)return;
      const {error:conversionError}=await db.rpc('inventory_convert_base_unit',{p_item_id:Number(inventoryEditingItemId),p_new_unit:newUnit,p_new_units_per_old_unit:factor,p_reason:`Base unit changed from ${oldUnit} to ${newUnit}`});
      if(conversionError){inventorySetMessage('Base-unit conversion failed: '+conversionError.message);return;}
    }

    // If only the default consumption changed, offer to synchronise mappings
    // that still use the old default. Custom per-test quantities are preserved.
    if(consumptionChanged&&!unitChanged){
      const {data:mappings,error:mappingReadError}=await db.from('inventory_test_item_mappings')
        .select('id,quantity_per_test,unit,branch_id,test_id')
        .eq('item_id',Number(inventoryEditingItemId))
        .eq('active',true)
        .eq('quantity_per_test',oldConsumption);
      if(mappingReadError){inventorySetMessage('Could not check existing test mappings: '+mappingReadError.message+'. Item was not updated.');return;}
      if((mappings||[]).length){
        const branchCount=new Set(mappings.map(m=>String(m.branch_id??'global'))).size;
        const shouldSync=confirm(
          `Default consumption for ${item.item_name} is changing from ${oldConsumption} to ${payload.consumption_per_test} ${newUnit} per test.\n\n${mappings.length} active test mapping(s) across ${branchCount} branch/global scope(s) still use the old default.\n\nUpdate those matching mappings too?\n\nChoose OK to synchronise them. Custom mappings with a different quantity will be preserved. Choose Cancel to update only the Item Master.`
        );
        if(shouldSync){
          mappingIdsToSync=mappings.map(m=>m.id);
          previousMappingQty=oldConsumption;
          previousMappingUnit=mappings[0]?.unit||newUnit;
          const {error:mappingUpdateError}=await db.from('inventory_test_item_mappings')
            .update({quantity_per_test:payload.consumption_per_test,unit:newUnit,updated_at:new Date().toISOString()})
            .in('id',mappingIdsToSync);
          if(mappingUpdateError){inventorySetMessage('Test mappings were not synchronised: '+mappingUpdateError.message+'. Item Master was not updated.');return;}
        }
      }
    }

    payload.unit=newUnit;
    oldItemPayload={item_name:item.item_name,category:item.category,unit:item.unit,consumption_per_test:item.consumption_per_test,purchase_unit:item.purchase_unit||null,purchase_to_base_factor:Number(item.purchase_to_base_factor||1)};
    result=await db.from('inventory_items').update(payload).eq('id',inventoryEditingItemId);
    if(result.error&&mappingIdsToSync.length){
      const {error:rollbackError}=await db.from('inventory_test_item_mappings')
        .update({quantity_per_test:previousMappingQty,unit:previousMappingUnit,updated_at:new Date().toISOString()})
        .in('id',mappingIdsToSync);
      inventorySetMessage(rollbackError
        ? `Item update failed: ${result.error.message}. WARNING: mapping rollback also failed: ${rollbackError.message}. Please inspect the affected mappings.`
        : `Item update failed: ${result.error.message}. The mapping changes were rolled back.`);
      return;
    }
  }else{
    payload.unit=$('inventoryItemUnit').value;
    payload.active=true;
    payload.created_by=user.id;
    result=await db.from('inventory_items').insert(payload);
  }

  if(result.error){inventorySetMessage(result.error.message);return;}
  resetInventoryItemForm();
  await loadInventoryModule();
  const syncMessage=mappingIdsToSync.length?` ${mappingIdsToSync.length} active test mapping(s) synchronised; custom quantities were preserved.`:'';
  const unitMessage=wasEditing&&oldItemPayload&&String(oldItemPayload.unit).toLowerCase()!==String(payload.unit).toLowerCase()?' Base-unit conversion completed; review branch-specific reagent mappings.':'';
  inventorySetMessage(wasEditing?`Inventory item updated successfully.${syncMessage}${unitMessage}`:'Inventory item added.',true);
}
async function saveInventoryAssignment(event){event.preventDefault();if(!inventoryManager())return;const payload={branch_id:Number($('inventoryAssignBranch').value),item_id:Number($('inventoryAssignItem').value),min_stock:Number($('inventoryMinStock').value),reorder_qty:Number($('inventoryReorderQty').value),reporting_frequency_days:Number($('inventoryFrequency').value),active:true};if(!payload.branch_id||!payload.item_id||payload.reporting_frequency_days<1){inventorySetMessage('Select a branch, item and valid reporting frequency.');return;}const {error}=await db.from('inventory_branch_assignments').upsert(payload,{onConflict:'branch_id,item_id'});if(error){inventorySetMessage(error.message);return;}await loadInventoryModule();inventorySetMessage('Branch inventory assignment saved.',true);}
async function submitInventoryClosing(){const branchId=inventoryManager()?Number($('inventoryBranchFilter').value):Number(profile?.branch_id);if(!branchId){inventorySetMessage('Select the branch for this closing stock entry.');return;}const lines=[...document.querySelectorAll('[data-inventory-qty]')].map(input=>({assignment_id:Number(input.dataset.inventoryQty),quantity:input.value===''?null:Number(input.value)}));if(!lines.length||lines.some(x=>x.quantity===null||!Number.isFinite(x.quantity)||x.quantity<0)){inventorySetMessage('Enter a valid physical quantity for every assigned item. Use 0 for zero stock.');return;}const reconLines=lines.map(line=>{const assignment=inventoryAssignmentsCache.find(a=>String(a.id)===String(line.assignment_id));return {item_id:Number(assignment?.item_id),physical_qty:line.quantity};});if(reconLines.some(x=>!x.item_id)){inventorySetMessage('Could not resolve an assigned inventory item for reconciliation. Refresh and try again.');return;}const {error:reconError}=await db.rpc('inventory_submit_closing_reconciliation',{p_branch_id:branchId,p_stock_date:$('inventoryAsOfDate').value||today,p_lines:reconLines,p_explanation:$('inventoryClosingRemarks').value.trim()});if(reconError){inventorySetMessage('Reconciliation submission failed: '+reconError.message);return;}const {data,error}=await db.rpc('inventory_submit_closing_stock',{p_branch_id:branchId,p_stock_date:$('inventoryAsOfDate').value||today,p_remarks:$('inventoryClosingRemarks').value.trim(),p_lines:lines});if(error){inventorySetMessage('Reconciliation was recorded, but closing-stock history failed: '+error.message);return;}$('inventoryClosingRemarks').value='';await loadInventoryModule();inventorySetMessage('Physical closing stock submitted. System-versus-physical reconciliation is now pending Management review.',true);}
async function submitInventoryTestCounts(){
  const branchId=Number(profile?.branch_id);if(!branchId||inventoryManager()){inventorySetMessage('Daily test counts can be submitted by branch staff only.');return;}
  const date=$('inventoryAsOfDate')?.value||today;for(const input of document.querySelectorAll('[data-inventory-test-count]'))inventoryTestCountDrafts.set(String(input.dataset.testId),input.value);const mappedTests=inventoryMappedTestsForBranch(branchId);if(!mappedTests.length){inventorySetMessage('No tests are mapped to this branch yet. Please contact Admin / Management.');return;}const invalidEntry=mappedTests.map(t=>({test:t,info:inventoryMappedTestCapacity(branchId,t.id),count:Number(inventoryTestCountDrafts.get(String(t.id))||0)})).find(x=>x.count>0&&(!x.info.ready||x.count>x.info.capacity));if(invalidEntry){inventorySetMessage(`${invalidEntry.test.test_name}: ${invalidEntry.info.reason}. Maximum allowed: ${invalidEntry.info.capacity||0}.`);return;}
  const counts=mappedTests.map(t=>({test_id:Number(t.id),tests_performed:String(inventoryTestCountDrafts.get(String(t.id))??'').trim()===''?0:Number(inventoryTestCountDrafts.get(String(t.id)))}));
  if(counts.some(x=>!Number.isInteger(x.tests_performed)||x.tests_performed<0)){inventorySetMessage('Test counts must be whole numbers greater than or equal to zero.');return;}
  if(!counts.length){inventorySetMessage('No active B2B tests are available.');return;}
  const {error}=await db.rpc('inventory_save_daily_test_counts',{p_branch_id:branchId,p_count_date:date,p_counts:counts,p_remarks:''});
  if(error){inventorySetMessage(`Test-count submission failed: ${error.message}`);return;}
  await loadInventoryModule();inventorySetMessage('Daily test counts saved. Stock deductions or correction adjustments have been posted to the branch ledger.',true);
}
function addSupplierInvoiceLine(isNew){inventoryInvoiceDraftLines.push({key:inventoryInvoiceLineSeq++,isNew,item_id:'',requested_item_name:'',requested_category:'reagent',requested_base_unit:'ml',quantity:1,rate:0,tax_percent:0,purchase_unit:'',purchase_to_base_factor:1});renderSupplierInvoiceDraft();}
function inventoryPurchaseDefaults(itemId){const item=inventoryItemsCache.find(i=>String(i.id)===String(itemId));return item?{purchase_unit:item.purchase_unit||inventoryUnitLabel(item.unit)||item.unit||'',purchase_to_base_factor:Number(item.purchase_to_base_factor)>0?Number(item.purchase_to_base_factor):1}:null;}
function inventoryInvoiceBasePreview(line){const item=inventoryItemsCache.find(i=>String(i.id)===String(line.item_id));const base=Number(line.quantity||0)*Number(line.purchase_to_base_factor||0);return item?`${base.toLocaleString('en-IN',{maximumFractionDigits:3})} ${esc(inventoryUnitLabel(item.unit)||item.unit||'base units')}`:'Select an item to calculate base stock';}
function renderSupplierInvoiceDraft(){const host=$('inventoryInvoiceLines');if(!host)return;host.innerHTML=inventoryInvoiceDraftLines.map(l=>`<div class="inventory-map-reagent-row" data-invoice-line="${l.key}" style="display:grid;grid-template-columns:2fr 1fr 1fr 1fr 1fr auto;gap:8px;margin:8px 0;align-items:end">${l.isNew?`<div><label>New product name</label><input data-inv-k="requested_item_name" value="${esc(l.requested_item_name)}" required></div><div><label>Category</label><select data-inv-k="requested_category"><option value="reagent" ${l.requested_category==='reagent'?'selected':''}>Reagent</option><option value="consumable" ${l.requested_category==='consumable'?'selected':''}>Consumable</option></select></div><div><label>Base unit</label><select data-inv-k="requested_base_unit"><option value="ml">ML</option><option value="nos">Nos</option><option value="tests">Tests</option></select></div>`:`<div><label>Inventory item</label><select data-inv-k="item_id"><option value="">Select item</option>${inventoryItemsCache.map(i=>`<option value="${i.id}" ${String(l.item_id)===String(i.id)?'selected':''}>${esc(i.item_name)} · ${esc(inventoryUnitLabel(i.unit))}</option>`).join('')}</select></div><div><label>Purchase unit</label><input data-inv-k="purchase_unit" value="${esc(l.purchase_unit||'')}" readonly aria-readonly="true" title="Automatically taken from Item Master"></div><div><label>Base units per purchase unit</label><input type="number" min="0.000001" step="0.000001" data-inv-k="purchase_to_base_factor" value="${l.purchase_to_base_factor}" readonly aria-readonly="true" title="Automatically taken from Item Master"><small data-invoice-base-preview>${inventoryInvoiceBasePreview(l)}</small></div>`}<div><label>Quantity</label><input type="number" min="0.001" step="0.001" data-inv-k="quantity" value="${l.quantity}"></div><div><label>Rate ₹</label><input type="number" min="0" step="0.01" data-inv-k="rate" value="${l.rate}"></div><div><label>Tax %</label><input type="number" min="0" max="100" step="0.01" data-inv-k="tax_percent" value="${l.tax_percent}"></div><button type="button" class="secondary" data-invoice-remove="${l.key}">Remove</button></div>`).join('')||'<p class="inventory-empty">Add one or more invoice products.</p>';updateSupplierInvoiceTotal();}
function updateSupplierInvoiceDraft(e){const row=e.target.closest('[data-invoice-line]');if(!row)return;const line=inventoryInvoiceDraftLines.find(x=>x.key===Number(row.dataset.invoiceLine));if(!line)return;const field=e.target.dataset.invK;if(field==='item_id'){line.item_id=e.target.value;const defaults=inventoryPurchaseDefaults(line.item_id);if(defaults){line.purchase_unit=defaults.purchase_unit;line.purchase_to_base_factor=defaults.purchase_to_base_factor;const unit=row.querySelector('[data-inv-k="purchase_unit"]'),factor=row.querySelector('[data-inv-k="purchase_to_base_factor"]');if(unit)unit.value=line.purchase_unit;if(factor)factor.value=line.purchase_to_base_factor;}}else if(field)line[field]=['quantity','rate','tax_percent','purchase_to_base_factor'].includes(field)?Number(e.target.value):e.target.value;const preview=row.querySelector('[data-invoice-base-preview]');if(preview)preview.textContent=inventoryInvoiceBasePreview(line);updateSupplierInvoiceTotal();}
function updateSupplierInvoiceTotal(){const total=inventoryInvoiceDraftLines.reduce((a,l)=>a+l.quantity*l.rate*(1+l.tax_percent/100),0);if($('inventoryInvoiceTotal'))$('inventoryInvoiceTotal').textContent=`Invoice total: ${total.toLocaleString('en-IN',{style:'currency',currency:'INR'})}`;}
async function submitSupplierInvoice(e){e.preventDefault();if(!inventoryInvoiceDraftLines.length){inventorySetMessage('Add at least one product to the supplier invoice.');return;}if(inventoryInvoiceDraftLines.some(l=>l.isNew?!l.requested_item_name.trim():!l.item_id)||inventoryInvoiceDraftLines.some(l=>l.quantity<=0||l.rate<0||l.tax_percent<0||l.tax_percent>100||(!l.isNew&&(!Number.isFinite(Number(l.purchase_to_base_factor))||Number(l.purchase_to_base_factor)<=0)))){inventorySetMessage('Complete every product line with valid product, quantity, rate, tax and purchase conversion factor.');return;}const mismatched=inventoryInvoiceDraftLines.filter(l=>!l.isNew).find(l=>{const d=inventoryPurchaseDefaults(l.item_id);return !d||String(l.purchase_unit||'').trim().toLowerCase()!==String(d.purchase_unit||'').trim().toLowerCase()||Math.abs(Number(l.purchase_to_base_factor)-Number(d.purchase_to_base_factor))>0.000001;});if(mismatched){inventorySetMessage('Purchase unit or conversion does not match Item Master. Re-select the inventory item.');return;}const branchId=Number(profile?.branch_id);if(!branchId){inventorySetMessage('Branch profile is missing.');return;}let billPath='';const file=$('inventoryInvoiceBill')?.files?.[0];if(file){const safe=file.name.replace(/[^a-zA-Z0-9._-]/g,'_');billPath=`${branchId}/${crypto.randomUUID()}_${safe}`;const up=await db.storage.from('inventory-purchase-bills').upload(billPath,file,{upsert:false,contentType:file.type||'application/octet-stream'});if(up.error){inventorySetMessage(`Bill upload failed: ${up.error.message}`);return;}}const payload=inventoryInvoiceDraftLines.map(l=>({item_id:l.isNew?null:Number(l.item_id)||null,requested_item_name:l.isNew?l.requested_item_name:null,requested_category:l.isNew?l.requested_category:null,requested_base_unit:l.isNew?l.requested_base_unit:null,quantity:Number(l.quantity),rate:Number(l.rate),tax_percent:Number(l.tax_percent),purchase_unit:l.purchase_unit||null,purchase_to_base_factor:Number(l.purchase_to_base_factor||1)}));const {error}=await db.rpc('inventory_submit_supplier_invoice',{p_branch_id:branchId,p_supplier:$('inventoryInvoiceSupplier').value.trim(),p_invoice_number:$('inventoryInvoiceNumber').value.trim(),p_invoice_date:$('inventoryInvoiceDate').value,p_bill_path:billPath,p_remarks:$('inventoryInvoiceNotes').value.trim(),p_lines:payload});if(error){inventorySetMessage(error.message);return;}e.target.reset();inventoryInvoiceDraftLines=[];renderSupplierInvoiceDraft();await loadInventoryModule();inventorySetMessage('Supplier invoice submitted to Management. Stock has not been changed.',true);}
function renderSupplierInvoiceLists(){
  const rows=inventoryInvoiceCache||[];
  const mine=$('inventoryMyInvoices');
  if(mine)mine.innerHTML=rows.slice(0,20).map(r=>`<div class="inventory-history-row"><span><strong>${esc(r.supplier_name)} · ${esc(r.invoice_number)}</strong><br><small>${esc(r.invoice_date)} · ${esc(inventoryBranchName(r.branch_id))} · ₹${Number(r.grand_total||0).toLocaleString('en-IN')}</small></span><span class="inventory-status-pill ${r.status==='approved'?'received':r.status==='pending'?'pending':'rejected'}">${esc(r.status)}</span></div>`).join('')||'<p class="inventory-empty">No supplier bills submitted yet.</p>';
  const admin=$('inventoryInvoiceApprovalRows');
  if(!admin)return;
  const canManage=['admin','management'].includes(String(profile?.role||'').toLowerCase());
  const pending=rows.filter(r=>r.status==='pending').length;
  const approved=rows.filter(r=>r.status==='approved').length;
  const rejected=rows.filter(r=>r.status==='rejected').length;
  admin.innerHTML=`<div class="purchase-hub-toolbar"><div class="purchase-hub-metrics"><div class="purchase-hub-metric"><span>ALL BILLS</span><strong>${rows.length}</strong></div><div class="purchase-hub-metric is-pending"><span>AWAITING</span><strong>${pending}</strong></div><div class="purchase-hub-metric is-approved"><span>APPROVED</span><strong>${approved}</strong></div><div class="purchase-hub-metric is-rejected"><span>REJECTED</span><strong>${rejected}</strong></div></div><div class="purchase-hub-filters"><input type="search" id="purchaseHubSearch" placeholder="Search supplier, invoice or branch…" aria-label="Search supplier bills"><select id="purchaseHubStatus" aria-label="Filter bills by status"><option value="all">All statuses</option><option value="pending">Awaiting approval</option><option value="approved">Approved</option><option value="rejected">Rejected</option></select></div></div><div class="purchase-hub-list">${rows.map(r=>{
    const lines=r.inventory_purchase_invoice_lines||[];
    const newLines=lines.filter(l=>!l.item_id);
    const status=r.status==='approved'?'approved':r.status==='pending'?'pending':'rejected';
    const statusLabel=status==='pending'?'Awaiting approval':status==='approved'?'Approved':'Rejected';
    const attachment=canManage&&r.bill_path?`<div class="purchase-hub-file"><span class="purchase-hub-file-icon">▤</span><span class="purchase-hub-file-meta"><strong>Original supplier bill</strong><small>Secure attachment · Preview or download</small></span><button type="button" class="purchase-hub-file-btn" data-bill-preview="${esc(r.id)}">Preview</button><button type="button" class="purchase-hub-file-btn is-download" data-bill-download="${esc(r.id)}">↓ Download</button></div>`:r.bill_path?'<div class="purchase-hub-file-note">Bill attachment available to Admin and Management</div>':'<div class="purchase-hub-file-note is-missing">No bill attachment uploaded</div>';
    const actions=`${canManage&&status==='approved'?`<button type="button" class="purchase-hub-action secondary" data-invoice-edit="${esc(r.id)}">Edit approved invoice</button>`:''}${inventoryManager()&&status==='pending'?`${newLines.map(l=>`<button type="button" class="purchase-hub-action secondary" data-invoice-create-item="${esc(l.id)}">Create: ${esc(l.requested_item_name)}</button>`).join('')}<button type="button" class="purchase-hub-action is-primary" data-invoice-review="approved" data-invoice-id="${esc(r.id)}">Approve &amp; post stock</button><button type="button" class="purchase-hub-action is-danger" data-invoice-review="rejected" data-invoice-id="${esc(r.id)}">Reject</button>`:''}`;
    const searchText=[r.supplier_name,r.invoice_number,inventoryBranchName(r.branch_id),r.status].join(' ').toLowerCase();
    return `<article class="purchase-hub-card" data-purchase-status="${status}" data-purchase-search="${esc(searchText)}"><div class="purchase-hub-card-main"><div class="purchase-hub-card-heading"><div class="purchase-hub-identity"><span class="purchase-hub-branch">${esc(inventoryBranchName(r.branch_id))}</span><h4>${esc(r.supplier_name||'Supplier not specified')}</h4><p>Invoice <strong>${esc(r.invoice_number||'—')}</strong> <span>·</span> ${esc(r.invoice_date||'Date not specified')}</p></div><span class="purchase-hub-status ${status}"><i></i>${statusLabel}</span></div><div class="purchase-hub-facts"><div><span>INVOICE TOTAL</span><strong>₹${Number(r.grand_total||0).toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2})}</strong></div><div><span>LINE ITEMS</span><strong>${lines.length} <small>items</small></strong></div><div><span>BRANCH</span><strong>${esc(inventoryBranchName(r.branch_id))}</strong></div></div><details class="purchase-hub-lines"><summary>View invoice items <span>${lines.length} lines</span></summary><div class="purchase-hub-line-list">${lines.map(l=>`<div><span>${esc(l.inventory_items?.item_name||l.requested_item_name||'Item')}${!l.item_id?'<em>New item</em>':''}</span><strong>${Number(l.quantity||0).toLocaleString('en-IN')} × ₹${Number(l.rate||0).toLocaleString('en-IN')} <small>+ ${Number(l.tax_percent||0)}% tax</small></strong></div>`).join('')||'<small>No line items available.</small>'}</div></details>${attachment}<div class="purchase-hub-card-actions">${actions}</div></div></article>`;
  }).join('')||'<div class="purchase-hub-empty"><strong>No supplier bills found</strong><span>Submitted supplier invoices will appear here.</span></div>'}</div>`;
  const search=$('purchaseHubSearch'),statusFilter=$('purchaseHubStatus');
  const applyFilters=()=>{const q=(search?.value||'').trim().toLowerCase(),st=statusFilter?.value||'all';admin.querySelectorAll('.purchase-hub-card').forEach(card=>{card.hidden=!((st==='all'||card.dataset.purchaseStatus===st)&&(card.dataset.purchaseSearch||'').includes(q));});};
  search?.addEventListener('input',applyFilters);statusFilter?.addEventListener('change',applyFilters);
}

function openApprovedInvoiceEditor(invoiceId){
  if(!['admin','management'].includes(String(profile?.role||'').toLowerCase())){inventorySetMessage('Only Admin and Management can edit approved invoices.');return;}
  const inv=inventoryInvoiceCache.find(x=>String(x.id)===String(invoiceId));
  if(!inv||inv.status!=='approved'){inventorySetMessage('Only an approved invoice can be edited. Refresh and try again.');return;}
  approvedInvoiceEditor={invoice:inv,supplier:inv.supplier_name||'',invoice_number:inv.invoice_number||'',invoice_date:inv.invoice_date||'',remarks:inv.remarks||'',lines:(inv.inventory_purchase_invoice_lines||[]).map(l=>{const master=inventoryPurchaseDefaults(l.item_id);return {...l,purchase_unit:master?.purchase_unit??l.purchase_unit,purchase_to_base_factor:master?.purchase_to_base_factor??Number(l.purchase_to_base_factor||1),key:approvedInvoiceEditorSeq++,_deleted:false};})};
  renderApprovedInvoiceEditor();
}
function approvedInvoiceLineTotal(l){const sub=Number(l.quantity||0)*Number(l.rate||0);return sub+sub*Number(l.tax_percent||0)/100;}
function renderApprovedInvoiceEditor(){
  if(!approvedInvoiceEditor)return;
  let modal=document.getElementById('approvedInvoiceEditModal');
  if(!modal){modal=document.createElement('div');modal.id='approvedInvoiceEditModal';modal.className='approved-invoice-modal';document.body.appendChild(modal);}
  const inv=approvedInvoiceEditor.invoice, lines=approvedInvoiceEditor.lines.filter(l=>!l._deleted);
  const subtotal=lines.reduce((a,l)=>a+Number(l.quantity||0)*Number(l.rate||0),0),tax=lines.reduce((a,l)=>{const sub=Number(l.quantity||0)*Number(l.rate||0);return a+sub*Number(l.tax_percent||0)/100;},0),grand=subtotal+tax;
  modal.innerHTML=`<div class="approved-invoice-backdrop" data-approved-editor-close></div><section class="approved-invoice-dialog" role="dialog" aria-modal="true" aria-labelledby="approvedInvoiceEditTitle"><header class="approved-invoice-dialog-head"><div><span class="inventory-costing-eyebrow">PURCHASE VERIFICATION · CONTROLLED REVISION</span><h2 id="approvedInvoiceEditTitle">Edit approved invoice</h2><p>${esc(inventoryBranchName(inv.branch_id))} · Original invoice total ₹${Number(inv.grand_total||0).toLocaleString('en-IN',{minimumFractionDigits:2})}</p></div><button type="button" class="secondary" data-approved-editor-close aria-label="Close">✕</button></header><div class="approved-invoice-header-grid"><label>Supplier<input data-approved-head="supplier" value="${esc(approvedInvoiceEditor.supplier)}"></label><label>Invoice number<input data-approved-head="invoice_number" value="${esc(approvedInvoiceEditor.invoice_number)}"></label><label>Invoice date<input type="date" data-approved-head="invoice_date" value="${esc(String(approvedInvoiceEditor.invoice_date).slice(0,10))}"></label><label class="approved-invoice-remarks">Remarks<input data-approved-head="remarks" value="${esc(approvedInvoiceEditor.remarks)}"></label></div><div class="approved-invoice-lines-head"><div><h3>Invoice items</h3><p>Edit quantity, rate, tax and purchase conversion. Add or remove rows below.</p></div><button type="button" class="secondary" data-approved-add-line>+ Add item</button></div><div class="approved-invoice-table-wrap"><table class="approved-invoice-table"><thead><tr><th>Inventory item</th><th>Purchase unit</th><th>Qty</th><th>Rate ₹</th><th>Tax %</th><th>Base units / purchase unit</th><th>Line total ₹</th><th></th></tr></thead><tbody>${lines.map(l=>`<tr data-approved-line="${l.key}"><td><select data-approved-k="item_id"><option value="">Select item</option>${inventoryItemsCache.map(i=>`<option value="${i.id}" ${String(l.item_id)===String(i.id)?'selected':''}>${esc(i.item_name)} · ${esc(inventoryUnitLabel(i.unit))}</option>`).join('')}</select></td><td><input data-approved-k="purchase_unit" value="${esc(l.purchase_unit||'')}" readonly aria-readonly="true" title="Must match Item Master"></td><td><input type="number" min="0.001" step="0.001" data-approved-k="quantity" value="${Number(l.quantity||0)}"></td><td><input type="number" min="0" step="0.01" data-approved-k="rate" value="${Number(l.rate||0)}"></td><td><input type="number" min="0" max="100" step="0.01" data-approved-k="tax_percent" value="${Number(l.tax_percent||0)}"></td><td><input type="number" min="0.000001" step="0.000001" data-approved-k="purchase_to_base_factor" value="${Number(l.purchase_to_base_factor||1)}" readonly aria-readonly="true" title="Must match Item Master"><small data-approved-base-preview>${(Number(l.quantity||0)*Number(l.purchase_to_base_factor||1)).toLocaleString('en-IN',{maximumFractionDigits:3})} ${esc(inventoryUnitLabel(inventoryItemsCache.find(i=>String(i.id)===String(l.item_id))?.unit)||'base units')}</small></td><td class="approved-line-total">${approvedInvoiceLineTotal(l).toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2})}</td><td><button type="button" class="approved-remove-line" data-approved-remove="${l.key}" title="Remove item">Delete</button></td></tr>`).join('')||'<tr><td colspan="8" class="inventory-empty">No invoice items. Add at least one item.</td></tr>'}</tbody></table></div><div class="approved-invoice-footer"><div class="approved-invoice-totals"><div><span>Subtotal</span><strong id="approvedInvoiceSubtotal">₹${subtotal.toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2})}</strong></div><div><span>Tax total</span><strong id="approvedInvoiceTax">₹${tax.toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2})}</strong></div><div class="approved-grand-total"><span>Revised grand total</span><strong id="approvedInvoiceGrand">₹${grand.toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2})}</strong></div></div><div class="approved-invoice-actions"><button type="button" class="secondary" data-approved-editor-close>Cancel</button><button type="button" data-approved-save>Save invoice revision</button></div></div><p class="approved-invoice-warning">Saving submits the complete revised invoice to Supabase for stock and cost-batch reconciliation. If validation fails, the transaction should be rolled back.</p></section>`;
  modal.classList.add('is-open');document.body.classList.add('approved-invoice-modal-open');
}
function updateApprovedInvoiceEditorLine(row){if(!approvedInvoiceEditor||!row)return;const line=approvedInvoiceEditor.lines.find(l=>String(l.key)===String(row.dataset.approvedLine));if(!line)return;const input=row.querySelector('[data-approved-k="quantity"]');line.quantity=Number(input?.value||0);line.rate=Number(row.querySelector('[data-approved-k="rate"]')?.value||0);line.tax_percent=Number(row.querySelector('[data-approved-k="tax_percent"]')?.value||0);line.purchase_to_base_factor=Number(row.querySelector('[data-approved-k="purchase_to_base_factor"]')?.value||0);line.purchase_unit=row.querySelector('[data-approved-k="purchase_unit"]')?.value||'';line.item_id=Number(row.querySelector('[data-approved-k="item_id"]')?.value||0)||null;}
function handleApprovedInvoiceEditorInput(e){const head=e.target.closest('[data-approved-head]');if(head&&approvedInvoiceEditor){approvedInvoiceEditor[head.dataset.approvedHead]=head.value;return;}const row=e.target.closest('[data-approved-line]');if(!row||!approvedInvoiceEditor)return;if(e.target.dataset.approvedK==='item_id'){const defaults=inventoryPurchaseDefaults(e.target.value);const line=approvedInvoiceEditor.lines.find(l=>String(l.key)===String(row.dataset.approvedLine));if(defaults&&line){line.item_id=Number(e.target.value);line.purchase_unit=defaults.purchase_unit;line.purchase_to_base_factor=defaults.purchase_to_base_factor;const unit=row.querySelector('[data-approved-k="purchase_unit"]'),factor=row.querySelector('[data-approved-k="purchase_to_base_factor"]');if(unit)unit.value=line.purchase_unit;if(factor)factor.value=line.purchase_to_base_factor;}}updateApprovedInvoiceEditorLine(row);const total=row.querySelector('.approved-line-total');const line=approvedInvoiceEditor.lines.find(l=>String(l.key)===String(row.dataset.approvedLine));if(total&&line)total.textContent=approvedInvoiceLineTotal(line).toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2});const basePreview=row.querySelector('[data-approved-base-preview]');if(basePreview&&line){const item=inventoryItemsCache.find(i=>String(i.id)===String(line.item_id));basePreview.textContent=`${(Number(line.quantity||0)*Number(line.purchase_to_base_factor||0)).toLocaleString('en-IN',{maximumFractionDigits:3})} ${inventoryUnitLabel(item?.unit)||'base units'}`;}const active=approvedInvoiceEditor.lines.filter(l=>!l._deleted),subtotal=active.reduce((a,l)=>a+Number(l.quantity||0)*Number(l.rate||0),0),tax=active.reduce((a,l)=>a+Number(l.quantity||0)*Number(l.rate||0)*Number(l.tax_percent||0)/100,0),grand=subtotal+tax;const fmt=n=>'₹'+n.toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2});if($('approvedInvoiceSubtotal'))$('approvedInvoiceSubtotal').textContent=fmt(subtotal);if($('approvedInvoiceTax'))$('approvedInvoiceTax').textContent=fmt(tax);if($('approvedInvoiceGrand'))$('approvedInvoiceGrand').textContent=fmt(grand);}
function handleApprovedInvoiceEditorClick(e){if(e.target.closest('[data-approved-editor-close]')){closeApprovedInvoiceEditor();return;}const add=e.target.closest('[data-approved-add-line]');if(add&&approvedInvoiceEditor){approvedInvoiceEditor.lines.push({key:approvedInvoiceEditorSeq++,item_id:null,quantity:1,rate:0,tax_percent:0,purchase_unit:'',purchase_to_base_factor:1,_deleted:false});renderApprovedInvoiceEditor();return;}const remove=e.target.closest('[data-approved-remove]');if(remove&&approvedInvoiceEditor){const line=approvedInvoiceEditor.lines.find(l=>String(l.key)===String(remove.dataset.approvedRemove));if(line)line._deleted=true;renderApprovedInvoiceEditor();return;}if(e.target.closest('[data-approved-save]'))void saveApprovedInvoiceEditor();}
function closeApprovedInvoiceEditor(){approvedInvoiceEditor=null;const modal=document.getElementById('approvedInvoiceEditModal');if(modal)modal.remove();document.body.classList.remove('approved-invoice-modal-open');}
async function saveApprovedInvoiceEditor(){if(!approvedInvoiceEditor)return;if(!['admin','management'].includes(String(profile?.role||'').toLowerCase())){inventorySetMessage('Only Admin and Management can edit approved invoices.');return;}const state=approvedInvoiceEditor,active=state.lines.filter(l=>!l._deleted);if(!state.supplier.trim()||!state.invoice_number.trim()||!state.invoice_date){inventorySetMessage('Supplier, invoice number and invoice date are required.');return;}if(!active.length){inventorySetMessage('An approved invoice must retain at least one item.');return;}if(active.some(l=>!l.item_id||!Number.isFinite(Number(l.quantity))||Number(l.quantity)<=0||!Number.isFinite(Number(l.rate))||Number(l.rate)<0||!Number.isFinite(Number(l.tax_percent))||Number(l.tax_percent)<0||Number(l.tax_percent)>100||!Number.isFinite(Number(l.purchase_to_base_factor))||Number(l.purchase_to_base_factor)<=0)){inventorySetMessage('Check every item: item, positive quantity, valid rate, tax (0–100%) and conversion factor are required.');return;}const masterMismatch=active.find(l=>{const d=inventoryPurchaseDefaults(l.item_id);return !d||String(l.purchase_unit||'').trim().toLowerCase()!==String(d.purchase_unit||'').trim().toLowerCase()||Math.abs(Number(l.purchase_to_base_factor)-Number(d.purchase_to_base_factor))>0.000001;});if(masterMismatch){inventorySetMessage('Purchase unit/conversion mismatch with Item Master. Reopen the line and select its inventory item again.');return;}const subtotal=active.reduce((a,l)=>a+Number(l.quantity)*Number(l.rate),0),tax=active.reduce((a,l)=>a+Number(l.quantity)*Number(l.rate)*Number(l.tax_percent)/100,0),grand=subtotal+tax;if(!confirm(`Confirm approved invoice revision?\nOriginal total: ₹${Number(state.invoice.grand_total||0).toFixed(2)}\nRevised total: ₹${grand.toFixed(2)}\nThe database will reconcile stock and cost batches.`))return;const payload=active.map(l=>({id:l.id||null,item_id:Number(l.item_id),quantity:Number(l.quantity),rate:Number(l.rate),tax_percent:Number(l.tax_percent),purchase_unit:l.purchase_unit||null,purchase_to_base_factor:Number(l.purchase_to_base_factor)}));const btn=document.querySelector('[data-approved-save]');if(btn){btn.disabled=true;btn.textContent='Saving…';}const {error}=await db.rpc('inventory_edit_approved_supplier_invoice',{p_invoice_id:state.invoice.id,p_supplier:state.supplier.trim(),p_invoice_number:state.invoice_number.trim(),p_invoice_date:state.invoice_date,p_remarks:state.remarks.trim(),p_lines:payload});if(error){if(btn){btn.disabled=false;btn.textContent='Save invoice revision';}inventorySetMessage('Invoice edit failed: '+error.message);return;}closeApprovedInvoiceEditor();await loadInventoryModule();inventorySetMessage('Approved invoice updated. Stock, cost batches and audit history were reconciled.',true);}

async function openSupplierBillAttachment(invoiceId,download=false){
  if(!['admin','management'].includes(String(profile?.role||'').toLowerCase())){inventorySetMessage('Only Admin and Management can access supplier bill attachments.');return;}
  const inv=(inventoryInvoiceCache||[]).find(x=>String(x.id)===String(invoiceId));
  if(!inv?.bill_path){inventorySetMessage('No bill attachment is available for this invoice.');return;}
  const previewWindow=download?null:window.open('about:blank','_blank');
  try{
    const options=download?{download:true}:{download:false};
    const {data,error}=await db.storage.from('inventory-purchase-bills').createSignedUrl(inv.bill_path,300,options);
    if(error||!data?.signedUrl)throw error||new Error('Secure bill link could not be created.');
    if(download){const a=document.createElement('a');a.href=data.signedUrl;a.download=(inv.invoice_number||'supplier-bill').replace(/[^a-zA-Z0-9._-]/g,'_');document.body.appendChild(a);a.click();a.remove();}
    else if(previewWindow&&!previewWindow.closed)previewWindow.location.href=data.signedUrl;
    else window.open(data.signedUrl,'_blank','noopener');
  }catch(err){if(previewWindow&&!previewWindow.closed)previewWindow.close();inventorySetMessage(`Bill attachment unavailable: ${err.message||'Unable to open file'}`);}
}
async function handleSupplierInvoiceAction(e){const preview=e.target.closest('[data-bill-preview]');if(preview){await openSupplierBillAttachment(preview.dataset.billPreview,false);return;}const download=e.target.closest('[data-bill-download]');if(download){await openSupplierBillAttachment(download.dataset.billDownload,true);return;}const edit=e.target.closest('[data-invoice-edit]');if(edit){openApprovedInvoiceEditor(edit.dataset.invoiceEdit);return;}const create=e.target.closest('[data-invoice-create-item]');if(create){const line=inventoryInvoiceCache.flatMap(r=>r.inventory_purchase_invoice_lines||[]).find(l=>String(l.id)===create.dataset.invoiceCreateItem);if(!line)return;const category=prompt('Inventory category: reagent or consumable',line.requested_category||'reagent');if(!category)return;const unit=prompt('Base stock unit: ml, nos or tests',line.requested_base_unit||'ml');if(!unit)return;const factor=Number(prompt('Base units per purchase unit',String(line.purchase_to_base_factor||1)));if(!Number.isFinite(factor)||factor<=0){inventorySetMessage('Invalid conversion factor.');return;}const {error}=await db.rpc('inventory_create_invoice_requested_item',{p_line_id:line.id,p_item_name:line.requested_item_name,p_category:category,p_base_unit:unit,p_purchase_unit:line.purchase_unit||unit,p_conversion:factor});if(error){inventorySetMessage(error.message);return;}await loadInventoryModule();inventorySetMessage('New inventory item created and assigned to the purchase branch. You can now approve the invoice.',true);return;}const review=e.target.closest('[data-invoice-review]');if(!review)return;const {error}=await db.rpc('inventory_review_supplier_invoice',{p_invoice_id:review.dataset.invoiceId,p_action:review.dataset.invoiceReview,p_notes:''});if(error){inventorySetMessage(error.message);return;}await loadInventoryModule();inventorySetMessage(review.dataset.invoiceReview==='approved'?'Invoice approved and stock posted to branch inventory.':'Purchase invoice review updated.',true);}

async function submitInventoryPurchase(event){event.preventDefault();const itemId=Number($('inventoryRequestItem').value),qty=Number($('inventoryRequestQty').value);if(!itemId||!Number.isFinite(qty)||qty<=0){inventorySetMessage('Select an item and enter a requested quantity.');return;}const {data,error}=await db.rpc('inventory_create_purchase_request',{p_branch_id:Number(profile.branch_id),p_notes:$('inventoryRequestNotes').value.trim(),p_lines:[{item_id:itemId,requested_qty:qty}]});if(error){inventorySetMessage(error.message);return;}event.target.reset();await loadInventoryModule();inventorySetMessage('Procurement request sent to Management for approval.',true);}
async function handleInventoryRequestAction(event){const button=event.target.closest('[data-inventory-request-action]');if(!button)return;const id=button.dataset.requestId,action=button.dataset.inventoryRequestAction;let result;if(action==='received'){const request=inventoryRequestsCache.find(r=>String(r.id)===String(id));const lines=(request?.inventory_purchase_request_lines||[]).map(l=>({line_id:l.id,received_qty:Number(l.approved_qty??l.requested_qty)}));result=await db.rpc('inventory_receive_purchase_request',{p_request_id:id,p_lines:lines,p_notes:'Received and entered through Inventory & Procurement module'});}else result=await db.rpc('inventory_review_purchase_request',{p_request_id:id,p_action:action,p_notes:''});if(result.error){inventorySetMessage(result.error.message);return;}await loadInventoryModule();inventorySetMessage(action==='approved'?'Purchase request approved.':action==='rejected'?'Purchase request rejected.':'Receipt recorded and added to stock ledger.',true);}
async function saveInventoryMovement(event){event.preventDefault();if(!inventoryManager())return;const payload={branch_id:Number($('inventoryMovementBranch').value),item_id:Number($('inventoryMovementItem').value),movement_type:$('inventoryMovementType').value,quantity:Number($('inventoryMovementQty').value),movement_date:$('inventoryMovementDate').value||today,remarks:$('inventoryMovementNotes').value.trim(),created_by:user.id};if(!payload.branch_id||!payload.item_id||!Number.isFinite(payload.quantity)||payload.quantity<=0){inventorySetMessage('Complete all stock movement fields with a positive quantity.');return;}const {error}=await db.from('inventory_movements').insert(payload);if(error){inventorySetMessage(error.message);return;}event.target.reset();$('inventoryMovementDate').value=today;await loadInventoryModule();inventorySetMessage('Stock movement recorded successfully.',true);}

function updatePortalBranchVisibility() {
  const isStaff = $('portalRole')?.value === 'branch_staff';
  show('portalBranchWrap', isStaff);
  $('portalBranch').required = isStaff;
}

async function callAdminUserFunction(payload) {
  const { data: sessionData } = await db.auth.getSession();
  const token = sessionData?.session?.access_token;
  if (!token) throw new Error('Your session has expired. Sign in again.');
  const { data, error } = await db.functions.invoke('admin-manage-user', {
    body: payload,
    headers: { Authorization: 'Bearer ' + token }
  });
  if (error) {
    let detail = error.message || 'Request failed.';
    try {
      const ctx = error.context;
      if (ctx && typeof ctx.json === 'function') {
        const body = await ctx.json();
        if (body?.error) detail = body.error;
      }
    } catch (_) {}
    throw new Error(detail);
  }
  if (data?.error) throw new Error(data.error);
  return data;
}

async function createPortalUser(e) {
  e.preventDefault();
  if (profile?.role !== 'admin') {
    msg('portalUserMsg','Only the Super Admin can create accounts.');
    return;
  }
  const role = $('portalRole').value;
  const payload = {
    action: 'create',
    full_name: $('portalFullName').value.trim(),
    email: $('portalEmail').value.trim().toLowerCase(),
    password: $('portalPassword').value,
    role,
    branch_id: role === 'branch_staff' ? Number($('portalBranch').value) : null
  };
  msg('portalUserMsg','Creating account…');
  try {
    const result = await callAdminUserFunction(payload);
    $('portalUserForm').reset();
    updatePortalBranchVisibility();
    msg('portalUserMsg', 'Account created for ' + (result.user?.email || payload.email) + '.', true);
    await loadPortalUsers();
  } catch (err) {
    msg('portalUserMsg',err.message || 'Could not create account.');
  }
}

async function setPortalUserActive(userId, active) {
  if (profile?.role !== 'admin') return;
  try {
    await callAdminUserFunction({action:'set_active', user_id:userId, active});
    await loadPortalUsers();
    msg('portalUserMsg', 'Account status updated.', true);
  } catch (err) {
    msg('portalUserMsg',err.message || 'Could not update account.');
  }
}

async function changePortalPassword(userId, userName) {
  if (profile?.role !== 'admin') {
    msg('portalUserMsg', 'Only the Super Admin can change passwords.');
    return;
  }
  const password = prompt('Enter a new password for ' + userName + ' (minimum 8 characters):');
  if (password === null) return;
  if (password.length < 8) {
    msg('portalUserMsg', 'Password must contain at least 8 characters.');
    return;
  }
  const confirmPassword = prompt('Re-enter the new password:');
  if (confirmPassword === null) return;
  if (password !== confirmPassword) {
    msg('portalUserMsg', 'The passwords do not match.');
    return;
  }
  if (!confirm('Change the password for ' + userName + '?')) return;
  msg('portalUserMsg', 'Updating password…');
  try {
    await callAdminUserFunction({ action: 'reset_password', user_id: userId, password: password });
    msg('portalUserMsg', 'Password changed successfully.', true);
  } catch (err) {
    msg('portalUserMsg', err.message || 'Could not change password.');
  }
}

async function loadPortalUsers() {
  if (profile?.role !== 'admin') return;
  $('portalUserRows').innerHTML = '<tr><td colspan="6">Loading users...</td></tr>';
  try {
    const result = await callAdminUserFunction({ action: 'list' });
    const rows = result.users || [];
    $('portalUserRows').innerHTML = rows.map(u => {
      const branch = u.branch_name ? ((u.network || '') + ' - ' + u.branch_name) : 'All permitted branches';
      const action = u.role === 'admin'
        ? '<span class="pill">Protected admin</span>'
        : (u.active
          ? '<button type="button" class="secondary" data-user-id="' + esc(u.user_id) + '" data-active="false">Deactivate</button>'
          : '<button type="button" data-user-id="' + esc(u.user_id) + '" data-active="true">Reactivate</button>');
      const passwordButton = '<button type="button" class="secondary" data-reset-user="' + esc(u.user_id) + '" data-user-name="' + esc(u.full_name || u.email || 'user') + '">Change password</button>';
      return '<tr>' +
        '<td>' + esc(u.full_name || '-') + '</td>' +
        '<td>' + esc(u.email || '-') + '</td>' +
        '<td>' + esc(u.role || '-') + '</td>' +
        '<td>' + esc(branch) + '</td>' +
        '<td><span class="pill">' + (u.active ? 'Active' : 'Inactive') + '</span></td>' +
        '<td>' + action + ' ' + passwordButton + '</td>' +
        '</tr>';
    }).join('') || '<tr><td colspan="6">No portal users found.</td></tr>';

    $('portalUserRows').querySelectorAll('button[data-user-id]').forEach(btn => {
      btn.addEventListener('click', () => setPortalUserActive(btn.dataset.userId, btn.dataset.active === 'true'));
    });
    $('portalUserRows').querySelectorAll('button[data-reset-user]').forEach(btn => {
      btn.addEventListener('click', () => changePortalPassword(btn.dataset.resetUser, btn.dataset.userName));
    });
  } catch (err) {
    $('portalUserRows').innerHTML = '<tr><td colspan="6">' + esc(err.message || 'Could not load users.') + '</td></tr>';
  }
}

// Load all reports for the current month in pages, so MTD calculations do not depend on the recent-report limit.
async function loadAllCurrentMonthReports() {
  const start=monthStart($('performanceMonth')?.value || today);
  const [year,month]=start.split('-').map(Number);
  const nextMonth = month === 12 ? `${year+1}-01-01` : `${year}-${String(month+1).padStart(2,'0')}-01`;
  let all=[], from=0, pageSize=500;
  while(true) {
    const {data,error}=await db.from('daily_reports').select('id,branch_id,report_date,total_sales,patient_count,status')
      .gte('report_date',start).lt('report_date',nextMonth).order('report_date',{ascending:false}).range(from,from+pageSize-1);
    if(error) throw error;
    all=all.concat(data||[]);
    if(!data || data.length<pageSize) break;
    from+=pageSize;
  }
  return all;
}

// Previous-month comparison is best-effort and must never block login or dashboard loading.
async function loadOverviewPreviousPeriodReports() {
  const selectedMonth=$('performanceMonth')?.value || today.slice(0,7);
  const [year,month]=selectedMonth.split('-').map(Number);
  const prevYear=month===1?year-1:year;
  const prevMonth=month===1?12:month-1;
  const prevStart=`${prevYear}-${String(prevMonth).padStart(2,'0')}-01`;
  const elapsedDay=selectedMonth===today.slice(0,7)?Number(today.slice(8,10)):new Date(year,month,0).getDate();
  const prevEndDay=Math.min(elapsedDay,new Date(prevYear,prevMonth,0).getDate());
  const endDate=new Date(prevYear,prevMonth-1,prevEndDay+1);
  const endExclusive=`${endDate.getFullYear()}-${String(endDate.getMonth()+1).padStart(2,'0')}-${String(endDate.getDate()).padStart(2,'0')}`;
  let all=[],from=0,pageSize=500;
  while(true){
    const {data,error}=await db.from('daily_reports').select('id,branch_id,report_date,total_sales,patient_count,status')
      .gte('report_date',prevStart).lt('report_date',endExclusive).order('report_date',{ascending:false}).range(from,from+pageSize-1);
    if(error)throw error;
    all=all.concat(data||[]);
    if(!data||data.length<pageSize)break;
    from+=pageSize;
  }
  return all;
}

async function loadReports() {
  const {data:recent,error}=await db.from('daily_reports').select('id,branch_id,report_date,total_sales,patient_count,status').order('report_date',{ascending:false}).limit(500);
  if (error) { $('rows').innerHTML = '<tr><td colspan="7">' + esc(error.message) + '</td></tr>'; return; }
  reports=recent||[];
  let monthReports;
  try { monthReports=await loadAllCurrentMonthReports(); }
  catch(err) { $('targetMsg').textContent='Could not load complete month-to-date reports: '+(err.message||err); monthReports=reports.filter(r=>r.report_date?.startsWith(today.slice(0,7))); }
  const bm=new Map(branches.map(b=>[b.id,b]));
  const monthSales=monthReports.reduce((s,r)=>s+Number(r.total_sales||0),0);
  const patients=monthReports.reduce((s,r)=>s+Number(r.patient_count||0),0);
  const ds=monthReports.filter(r=>r.report_date===today).reduce((s,r)=>s+Number(r.total_sales||0),0);
  $('stats').innerHTML =
  '<div class="stat-card"><span>Today sales</span><strong>' + money(ds) + '</strong><small>Visible to this account</small></div>' +
  '<div class="stat-card"><span>MTD sales</span><strong>' + money(monthSales) + '</strong><small>Current month</small></div>' +
  '<div class="stat-card"><span>MTD patients</span><strong>' + patients.toLocaleString() + '</strong><small>Current month</small></div>';
  $('rows').innerHTML = reports.slice(0, 100).map(r => {
  const b = bm.get(r.branch_id) || {};
  return '<tr><td>' + esc(r.report_date) +
    '</td><td>' + esc(b.branch_name || 'Branch') +
    '</td><td>' + money(r.total_sales) +
    '</td><td>' + esc(r.patient_count) +
    '</td><td>' + esc(r.status || '') +
    '</td></tr>';
}).join('');
  $('reportMsg').textContent=profile.role==='branch_staff'?'Only permitted reports are displayed.':'Showing up to 100 recent reports from the latest 500 loaded rows. MTD summary uses paginated current-month records.';
  await renderTargets(monthReports);
  if(profile.role==='branch_staff') await loadStaffMonthComparison();
  overviewReports = monthReports || [];
  try { overviewPreviousReports = await loadOverviewPreviousPeriodReports(); } catch (comparisonError) { overviewPreviousReports = []; }
  renderOverview();
  refreshSidebarVisibility();
  await renderCompliance(reports);
  const ids=reports.slice(0,100).map(r=>r.id);
  if(!ids.length) { $('packageSummary').textContent='No package data yet.'; return; }
  const {data:ps,error:pe}=await db.from('package_sales').select('package_name,quantity').in('report_id',ids);
  if(pe) { $('packageSummary').textContent='Package summary unavailable: '+pe.message; return; }
  const totals={}; (ps||[]).forEach(x=>totals[x.package_name]=(totals[x.package_name]||0)+Number(x.quantity||0));
  $('packageSummary').innerHTML = Object.entries(totals)
  .filter(x => x[1] > 0)
  .map(x => '<span class="pill">' + esc(x[0]) + ': ' + x[1] + '</span>')
  .join('') || 'No package counts recorded.';
}
function analyticsDateString(date) {
  const y=date.getFullYear(), m=String(date.getMonth()+1).padStart(2,'0'), d=String(date.getDate()).padStart(2,'0');
  return `${y}-${m}-${d}`;
}
function analyticsShiftDate(dateString, days) {
  const [y,m,d]=dateString.split('-').map(Number);
  const date=new Date(y,m-1,d); date.setDate(date.getDate()+days);
  return analyticsDateString(date);
}
function analyticsPeriodRanges() {
  const end=today;
  if ($('analyticsPeriod').value==='7d') {
    const currentStart=analyticsShiftDate(end,-6);
    return {currentStart,currentEnd:end,previousStart:analyticsShiftDate(currentStart,-7),previousEnd:analyticsShiftDate(currentStart,-1),label:`${currentStart} to ${end} compared with ${analyticsShiftDate(currentStart,-7)} to ${analyticsShiftDate(currentStart,-1)}`};
  }
  const [year,month,day]=end.split('-').map(Number);
  const prevMonthLast=new Date(year,month-1,0).getDate();
  const prevDay=Math.min(day,prevMonthLast);
  const previousStart=`${String(month===1?year-1:year).padStart(4,'0')}-${String(month===1?12:month-1).padStart(2,'0')}-01`;
  const previousEnd=`${previousStart.slice(0,7)}-${String(prevDay).padStart(2,'0')}`;
  return {currentStart:`${end.slice(0,7)}-01`,currentEnd:end,previousStart,previousEnd,label:`${end.slice(0,7)} month-to-date (${day} days) compared with ${previousStart.slice(0,7)} (${prevDay} days)`};
}
async function fetchAnalyticsReports(start,end) {
  let all=[],from=0,pageSize=500;
  while(true) {
    const {data,error}=await db.from('daily_reports').select('branch_id,report_date,total_sales,patient_count')
      .gte('report_date',start).lte('report_date',end).order('report_date',{ascending:true}).range(from,from+pageSize-1);
    if(error) throw error;
    all=all.concat(data||[]);
    if(!data || data.length<pageSize) break;
    from+=pageSize;
  }
  return all;
}
async function loadBranchAnalytics() {
  if(!profile || profile.role==='branch_staff' || !db) return;
  const rows=$('analyticsRows');
  rows.innerHTML='<tr><td colspan="8">Loading branch comparison…</td></tr>';
  $('analyticsMsg').textContent='Loading report records permitted for this account…';
  try {
    const range=analyticsPeriodRanges();
    const [current,previous]=await Promise.all([
      fetchAnalyticsReports(range.currentStart,range.currentEnd),
      fetchAnalyticsReports(range.previousStart,range.previousEnd)
    ]);
    window.__branchAnalyticsData={current,previous,range};
    renderBranchAnalytics();
  } catch(err) {
    rows.innerHTML='<tr><td colspan="8">Could not load analytics.</td></tr>';
    $('analyticsKpis').innerHTML='';
    $('analyticsMsg').textContent=(err.message||'Analytics query failed.')+' Check daily_reports access and Row Level Security.';
  }
}
function renderBranchAnalytics() {
  const data=window.__branchAnalyticsData;
  if(!data || !profile || profile.role==='branch_staff') return;
  const network=$('analyticsNetwork').value;
  const visible=branches.filter(b=>network==='ALL' || String(b.network).toUpperCase()===network);
  const sumFor=(rows,branchId)=>rows.filter(r=>String(r.branch_id)===String(branchId)).reduce((a,r)=>({sales:a.sales+Number(r.total_sales||0),patients:a.patients+Number(r.patient_count||0)}),{sales:0,patients:0});
  const results=visible.map(b=>{
    const c=sumFor(data.current,b.id), p=sumFor(data.previous,b.id);
    const salesChange=p.sales===0?(c.sales>0?null:0):((c.sales-p.sales)/p.sales)*100;
    const patientChange=p.patients===0?(c.patients>0?null:0):((c.patients-p.patients)/p.patients)*100;
    return {branch:b,current:c,previous:p,salesChange,patientChange,avg:c.patients?c.sales/c.patients:0};
  }).sort((a,b)=>b.current.sales-a.current.sales);
  const totals=results.reduce((a,r)=>({sales:a.sales+r.current.sales,patients:a.patients+r.current.patients,previousSales:a.previousSales+r.previous.sales,previousPatients:a.previousPatients+r.previous.patients}),{sales:0,patients:0,previousSales:0,previousPatients:0});
  const growth=(now,before)=>before===0?(now>0?null:0):((now-before)/before)*100;
  const salesGrowth=growth(totals.sales,totals.previousSales);
  const patientGrowth=growth(totals.patients,totals.previousPatients);
  const topSales=results[0];
  const topPatients=[...results].sort((a,b)=>b.current.patients-a.current.patients)[0];
  const bestGrowth=[...results].filter(r=>r.salesChange!==null && r.previous.sales>0).sort((a,b)=>b.salesChange-a.salesChange)[0];
  const growthText=v=>v===null?'New':`${v>=0?'+':''}${v.toFixed(1)}%`;
  $('analyticsPeriodLabel').textContent=data.range.label;
  $('analyticsKpis').innerHTML=
    `<div class="stat-card"><span>Total sales</span><strong>${money(totals.sales)}</strong><small>${growthText(salesGrowth)} vs previous period</small></div>`+
    `<div class="stat-card"><span>Total patients</span><strong>${totals.patients.toLocaleString('en-IN')}</strong><small>${growthText(patientGrowth)} vs previous period</small></div>`+
    `<div class="stat-card"><span>Network average bill</span><strong>${money(totals.patients?totals.sales/totals.patients:0)}</strong><small>Sales divided by patients</small></div>`+
    `<div class="stat-card"><span>Top sales branch</span><strong>${topSales?esc(topSales.branch.branch_name):'—'}</strong><small>${topSales?money(topSales.current.sales):'No sales recorded'}</small></div>`+
    `<div class="stat-card"><span>Top patient volume</span><strong>${topPatients?esc(topPatients.branch.branch_name):'—'}</strong><small>${topPatients?topPatients.current.patients.toLocaleString('en-IN')+' patients':'No patients recorded'}</small></div>`+
    `<div class="stat-card"><span>Best sales growth</span><strong>${bestGrowth?esc(bestGrowth.branch.branch_name):'—'}</strong><small>${bestGrowth?growthText(bestGrowth.salesChange):'No prior-period base'}</small></div>`;
  // Premium branch comparison visual (created dynamically to avoid changing the login/index shell).
  let visual=$('analyticsVisual');
  if(!visual) {
    visual=document.createElement('section');
    visual.id='analyticsVisual';
    visual.className='analytics-visual-panel';
    $('analyticsKpis').insertAdjacentElement('afterend',visual);
  }
  const chartMax=Math.max(1,...results.map(r=>r.current.sales));
  visual.innerHTML=`<div class="analytics-visual-head"><div><span class="analytics-visual-kicker">LIVE PERFORMANCE SNAPSHOT</span><h3>Branch sales comparison</h3><p>Current period sales by branch · ranked highest to lowest</p></div><div class="analytics-visual-total"><small>Network sales</small><strong>${money(totals.sales)}</strong></div></div><div class="analytics-bars">${results.map((r,i)=>{const pct=Math.max(r.current.sales?3:0,(r.current.sales/chartMax)*100);return `<div class="analytics-bar-row"><div class="analytics-bar-label"><span class="analytics-rank">${String(i+1).padStart(2,'0')}</span><strong>${esc(r.branch.branch_name)}</strong><small>${esc(r.branch.network)}</small></div><div class="analytics-bar-rail"><div class="analytics-bar-fill ${String(r.branch.network).toUpperCase()==='NEETHI'?'neethi':''}" style="width:${pct}%"></div></div><div class="analytics-bar-amount">${money(r.current.sales)}</div></div>`}).join('')}</div>`;
  // Additional management charts: patient volume, average bill and network split.
  let charts=$('analyticsExtraCharts');
  if(!charts) {
    charts=document.createElement('section');
    charts.id='analyticsExtraCharts';
    charts.className='analytics-extra-charts';
    charts.addEventListener('click',event=>{const button=event.target.closest('[data-analytics-branch]');if(button)renderBranchDrilldown(button.dataset.analyticsBranch);});
    visual.insertAdjacentElement('afterend',charts);
  }
  const chartCard=(title,subtitle,items,valueFn,formatFn,accent='')=>{
    const max=Math.max(1,...items.map(valueFn));
    return `<article class="analytics-mini-chart ${accent}"><div class="analytics-mini-head"><div><span class="analytics-visual-kicker">BRANCH COMPARISON</span><h3>${title}</h3><p>${subtitle}</p></div></div><div class="analytics-mini-list">${items.map((r,i)=>{const value=valueFn(r);const width=value>0?Math.max(3,value/max*100):0;return `<button type="button" class="analytics-mini-row analytics-mini-click" data-analytics-branch="${esc(String(r.branch.id))}" aria-label="Open ${esc(r.branch.branch_name)} daily details"><span class="analytics-mini-label"><span>${esc(r.branch.branch_name)}</span><strong>${formatFn(value)}</strong></span><span class="analytics-mini-track"><span class="analytics-mini-fill ${String(r.branch.network).toUpperCase()==='NEETHI'?'neethi':''}" style="width:${width}%"></span></span></button>`}).join('')}</div></article>`;
  };
  const byPatients=[...results].sort((a,b)=>b.current.patients-a.current.patients);
  const byAverage=[...results].sort((a,b)=>b.avg-a.avg);
  const networkTotals=['UNOMED','NEETHI'].map(name=>{
    const group=results.filter(r=>String(r.branch.network).toUpperCase()===name);
    const sales=group.reduce((n,r)=>n+r.current.sales,0);
    const patients=group.reduce((n,r)=>n+r.current.patients,0);
    return {name,sales,patients,average:patients?sales/patients:0};
  });
  const networkMax=Math.max(1,...networkTotals.map(n=>n.sales));
  charts.innerHTML=`<div class="analytics-extra-heading"><div><span class="analytics-visual-kicker">MANAGEMENT INSIGHTS</span><h3>Patient volume & average bill analysis</h3><p>These charts follow the selected comparison period and network filter.</p></div></div><div class="analytics-extra-grid">${chartCard('Patient volume by branch','Patients served · highest to lowest',byPatients,r=>r.current.patients,v=>v.toLocaleString('en-IN'))}${chartCard('Average bill by branch','Sales divided by patients',byAverage,r=>r.avg,v=>money(v),'average')}</div><article class="analytics-network-chart"><div><span class="analytics-visual-kicker">NETWORK COMPARISON</span><h3>UNOMED vs NEETHI</h3><p>Sales contribution and patient volume for the selected period</p></div><div class="analytics-network-grid">${networkTotals.map(n=>`<div class="analytics-network-item"><div class="analytics-network-title"><strong>${n.name}</strong><b>${money(n.sales)}</b></div><div class="analytics-mini-track"><div class="analytics-mini-fill ${n.name==='NEETHI'?'neethi':''}" style="width:${n.sales/networkMax*100}%"></div></div><small>${n.patients.toLocaleString('en-IN')} patients · Avg bill ${money(n.average)}</small></div>`).join('')}</div></article>`;
  $('analyticsRows').innerHTML=results.map((r,i)=>`<tr><td>${i+1}</td><td><button type="button" class="analytics-branch-link" data-analytics-branch="${esc(String(r.branch.id))}" aria-label="View ${esc(r.branch.branch_name)} daily details">${esc(r.branch.branch_name)} <span>↗</span></button></td><td>${esc(r.branch.network)}</td><td>${money(r.current.sales)}</td><td class="${r.salesChange===null?'':r.salesChange>=0?'analytics-positive':'analytics-negative'}">${growthText(r.salesChange)}</td><td>${r.current.patients.toLocaleString('en-IN')}</td><td class="${r.patientChange===null?'':r.patientChange>=0?'analytics-positive':'analytics-negative'}">${growthText(r.patientChange)}</td><td>${money(r.avg)}</td></tr>`).join('') || '<tr><td colspan="8">No active branches found.</td></tr>';
  $('analyticsDrilldown').classList.add('hidden');
  $('analyticsMsg').textContent=`${results.length} branches · ${data.current.length} current-period reports and ${data.previous.length} previous-period reports visible to this account. Select a branch name to open its day-wise sales and patient details. A “New” change means the previous period had zero sales or patients.`;
}
function renderBranchDrilldown(branchId) {
  const data=window.__branchAnalyticsData;
  if(!data || !profile || profile.role==='branch_staff') return;
  const branch=branches.find(b=>String(b.id)===String(branchId));
  if(!branch) return;
  const daily=new Map();
  data.current.filter(r=>String(r.branch_id)===String(branchId)).forEach(r=>{
    const key=r.report_date;
    const item=daily.get(key)||{date:key,sales:0,patients:0};
    item.sales+=Number(r.total_sales||0);
    item.patients+=Number(r.patient_count||0);
    daily.set(key,item);
  });
  const days=[];
  let cursor=data.range.currentStart;
  while(cursor<=data.range.currentEnd) {
    days.push(daily.get(cursor)||{date:cursor,sales:0,patients:0});
    cursor=analyticsShiftDate(cursor,1);
  }
  const totals=days.reduce((a,d)=>({sales:a.sales+d.sales,patients:a.patients+d.patients}),{sales:0,patients:0});
  const maxSales=Math.max(1,...days.map(d=>d.sales));
  $('analyticsDetailTitle').textContent=branch.branch_name+' — '+branch.network;
  $('analyticsDetailPeriod').textContent='Daily breakdown for '+data.range.currentStart+' to '+data.range.currentEnd;
  $('analyticsDetailKpis').innerHTML=
    `<div class="stat-card"><span>Period sales</span><strong>${money(totals.sales)}</strong></div>`+
    `<div class="stat-card"><span>Patients served</span><strong>${totals.patients.toLocaleString('en-IN')}</strong></div>`+
    `<div class="stat-card"><span>Average bill</span><strong>${money(totals.patients?totals.sales/totals.patients:0)}</strong></div>`+
    `<div class="stat-card"><span>Reporting days</span><strong>${days.filter(d=>d.sales>0||d.patients>0).length} / ${days.length}</strong></div>`;
  $('analyticsDailyChart').innerHTML=days.map(d=>{
    const height=d.sales?Math.max(3,(d.sales/maxSales)*100):0;
    const label=d.date.slice(8,10)+'/'+d.date.slice(5,7);
    return `<div class="analytics-day"><div class="analytics-day-value">${d.sales?money(d.sales):'—'}</div><div class="analytics-day-track"><div class="analytics-day-bar" style="height:${height}%"></div></div><strong>${label}</strong><small>${d.patients} patients</small></div>`;
  }).join('');
  $('analyticsDailyRows').innerHTML=[...days].reverse().map(d=>`<tr><td>${d.date}</td><td>${money(d.sales)}</td><td>${d.patients.toLocaleString('en-IN')}</td><td>${money(d.patients?d.sales/d.patients:0)}</td></tr>`).join('');
  $('analyticsDrilldown').classList.remove('hidden');
  $('analyticsDrilldown').scrollIntoView({behavior:'smooth',block:'start'});
}

async function fetchTargetDashboardReports(start,end) {
  let all=[],from=0,pageSize=500;
  while(true) {
    const {data,error}=await db.from('daily_reports').select('branch_id,report_date,total_sales,patient_count')
      .gte('report_date',start).lte('report_date',end).order('report_date',{ascending:true}).range(from,from+pageSize-1);
    if(error) throw error;
    all=all.concat(data||[]);
    if(!data || data.length<pageSize) break;
    from+=pageSize;
  }
  return all;
}
async function loadTargetDashboard() {
  if(!profile || profile.role==='branch_staff' || !db) return;
  const month=$('targetDashboardMonth').value;
  if(!month) return;
  $('targetDashboardRows').innerHTML='<tr><td colspan="11">Loading target and sales data…</td></tr>';
  $('targetDashboardMsg').textContent='Loading records permitted for this account…';
  try {
    const start=month+'-01';
    const [year,mon]=month.split('-').map(Number);
    const lastDay=new Date(year,mon,0).getDate();
    const currentMonth=month===today.slice(0,7);
    const end=currentMonth?today:`${month}-${String(lastDay).padStart(2,'0')}`;
    const historyStartDate=new Date(year,mon-1-11,1);
    const historyStart=`${historyStartDate.getFullYear()}-${String(historyStartDate.getMonth()+1).padStart(2,'0')}-01`;
    const [{data:targetData,error:targetError},monthReports,historyReportsResult]=await Promise.all([
      db.from('branch_monthly_targets').select('branch_id,target_amount,target_month').gte('target_month',historyStart).lte('target_month',start),
      fetchTargetDashboardReports(start,end),
      fetchTargetDashboardReports(historyStart,end)
    ]);
    if(targetError) throw targetError;
    window.__targetDashboardData={month,start,end,lastDay,currentMonth,targets:targetData||[],reports:monthReports||[],historyStart,historyReports:historyReportsResult||[]};
    renderTargetDashboard();
  } catch(err) {
    $('targetDashboardRows').innerHTML='<tr><td colspan="11">Could not load target dashboard.</td></tr>';
    $('targetDashboardKpis').innerHTML='';
    $('targetDashboardMsg').textContent=(err.message||'Dashboard query failed.')+' Check branch_monthly_targets and daily_reports permissions.';
  }
}
function renderHistoricalMonthlyTrend(data) {
  const monthKeys=[];
  const [sy,sm]=data.historyStart.split('-').map(Number);
  for(let i=0;i<12;i++) {
    const d=new Date(sy,sm-1+i,1);
    monthKeys.push(`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`);
  }
  const monthMap=new Map(monthKeys.map(m=>[m,{month:m,unomed:0,neethi:0,target:0,patients:0}]));
  const branchNetwork=new Map(branches.map(b=>[String(b.id),String(b.network||'').toUpperCase()]));
  (data.historyReports||[]).forEach(r=>{
    const key=String(r.report_date||'').slice(0,7), row=monthMap.get(key);
    if(!row)return;
    const network=branchNetwork.get(String(r.branch_id));
    if(network==='UNOMED')row.unomed+=Number(r.total_sales||0);
    else if(network==='NEETHI')row.neethi+=Number(r.total_sales||0);
    row.patients+=Number(r.patient_count||0);
  });
  (data.targets||[]).forEach(t=>{
    const key=String(t.target_month||'').slice(0,7),row=monthMap.get(key);
    if(row)row.target+=Number(t.target_amount||0);
  });
  const rows=monthKeys.map(m=>{
    const r=monthMap.get(m);r.group=r.unomed+r.neethi;r.achievement=r.target?r.group/r.target*100:0;return r;
  });
  const max=Math.max(1,...rows.map(r=>r.group));
  const fmtMonth=m=>new Date(Number(m.slice(0,4)),Number(m.slice(5,7))-1,1).toLocaleDateString('en-IN',{month:'short',year:'2-digit'});
  const chart=$('historicalMonthlyChart');
  if(chart) chart.innerHTML=rows.map(r=>{
    const unH=r.unomed/max*100, neH=r.neethi/max*100;
    return `<div class="historical-month-column" title="${esc(fmtMonth(r.month))}: UNOMED ${money(r.unomed)}, NEETHI ${money(r.neethi)}, Group ${money(r.group)}"><div class="historical-month-total">${r.group?money(r.group):'—'}</div><div class="historical-month-bars"><span class="historical-bar-unomed" style="height:${Math.max(0,unH)}%"></span><span class="historical-bar-neethi" style="height:${Math.max(0,neH)}%"></span></div><strong>${esc(fmtMonth(r.month))}</strong></div>`;
  }).join('');
  const body=$('historicalMonthlyRows');
  if(body) body.innerHTML=rows.slice().reverse().map(r=>`<tr><td><strong>${esc(fmtMonth(r.month))}</strong></td><td>${money(r.unomed)}</td><td>${money(r.neethi)}</td><td><strong>${money(r.group)}</strong></td><td>${r.target?money(r.target):'—'}</td><td>${r.target?`${r.achievement.toFixed(1)}%`:'—'}</td></tr>`).join('');
  const range=$('historicalMonthlyRange');
  if(range)range.textContent=`${fmtMonth(monthKeys[0])} – ${fmtMonth(monthKeys[11])}`;
  const historySelect=$('historicalBranchMonth');
  if(historySelect){
    const selected=historySelect.value;
    historySelect.innerHTML=monthKeys.slice().reverse().map(m=>`<option value="${m}">${esc(fmtMonth(m))}</option>`).join('');
    historySelect.value=monthKeys.includes(selected)?selected:data.month;
  }
  renderHistoricalBranchComparison();
}

function renderHistoricalBranchComparison() {
  const data=window.__targetDashboardData;
  const body=$('historicalBranchRows');
  if(!data||!body)return;
  const selected=$('historicalBranchMonth')?.value||data.month;
  const network=$('historicalBranchNetwork')?.value||'ALL';
  const [yy,mm]=selected.split('-').map(Number);
  const prevDate=new Date(yy,mm-2,1);
  const previous=`${prevDate.getFullYear()}-${String(prevDate.getMonth()+1).padStart(2,'0')}`;
  const branchById=new Map(branches.map(b=>[String(b.id),b]));
  const makeRows=month=>{
    const sales=new Map();
    (data.historyReports||[]).forEach(r=>{
      if(String(r.report_date||'').slice(0,7)!==month)return;
      const id=String(r.branch_id);
      sales.set(id,(sales.get(id)||0)+Number(r.total_sales||0));
    });
    const targets=new Map((data.targets||[]).filter(t=>String(t.target_month||'').slice(0,7)===month).map(t=>[String(t.branch_id),Number(t.target_amount||0)]));
    return branches.filter(b=>network==='ALL'||String(b.network||'').toUpperCase()===network).map(branch=>{
      const actual=sales.get(String(branch.id))||0;
      const target=targets.get(String(branch.id))||0;
      return {branch,sales:actual,target,achievement:target?actual/target*100:0};
    }).sort((a,b)=>b.achievement-a.achievement||b.sales-a.sales);
  };
  const currentRows=makeRows(selected);
  const priorRows=makeRows(previous);
  const priorRank=new Map(priorRows.map((r,i)=>[String(r.branch.id),i+1]));
  body.innerHTML=currentRows.map((r,i)=>{
    const currentRank=i+1;
    const old=priorRank.get(String(r.branch.id));
    const previousRank=old?`#${old}`:'—';
    let movement='—';
    let movementClass='rank-movement-neutral';
    if(old){
      const delta=old-currentRank;
      if(delta>0){movement=`↑ ${delta} ${delta===1?'place':'places'}`;movementClass='rank-movement-up';}
      else if(delta<0){movement=`↓ ${Math.abs(delta)} ${Math.abs(delta)===1?'place':'places'}`;movementClass='rank-movement-down';}
      else movement='→ No change';
    }
    return `<tr><td><strong>#${currentRank}</strong></td><td><strong>${esc(r.branch.branch_name)}</strong></td><td>${esc(r.branch.network||'—')}</td><td>${money(r.sales)}</td><td>${r.target?money(r.target):'—'}</td><td>${r.target?`${r.achievement.toFixed(1)}%`:'—'}</td><td>${previousRank}</td><td><span class="${movementClass}">${movement}</span></td></tr>`;
  }).join('')||'<tr><td colspan="8">No branches found for this selection.</td></tr>';
  const monthLabel=new Date(yy,mm-1,1).toLocaleDateString('en-IN',{month:'long',year:'numeric'});
  const prevLabel=prevDate.toLocaleDateString('en-IN',{month:'short',year:'numeric'});
  const targetMissing=currentRows.filter(r=>!r.target).length;
  $('historicalBranchMsg').textContent=`${monthLabel} · ${currentRows.length} branches · Current rank compared with ${prevLabel}. Up arrow means improved position; down arrow means dropped position. ${targetMissing} branch(es) have no target; those branches are ranked by sales only when achievement ties.`;
}

function renderTargetDashboard() {
  const data=window.__targetDashboardData;
  if(!data || !profile || profile.role==='branch_staff') return;
  const network=$('targetDashboardNetwork').value;
  const visible=branches.filter(b=>network==='ALL'||String(b.network).toUpperCase()===network);
  renderHistoricalMonthlyTrend(data);
  const targetMap=new Map(data.targets.filter(t=>t.target_month===data.start).map(t=>[String(t.branch_id),Number(t.target_amount||0)]));
  const salesMap=new Map(),patientMap=new Map();
  data.reports.forEach(r=>{
    const id=String(r.branch_id);
    salesMap.set(id,(salesMap.get(id)||0)+Number(r.total_sales||0));
    patientMap.set(id,(patientMap.get(id)||0)+Number(r.patient_count||0));
  });
  const elapsedWorking=countWorkingDays(data.start,data.end);
  const totalWorking=countWorkingDays(data.start,`${data.month}-${String(data.lastDay).padStart(2,'0')}`);
  const remainingWorking=Math.max(0,totalWorking-elapsedWorking);
  const rows=visible.map(branch=>{
    const target=targetMap.get(String(branch.id))||0;
    const sales=salesMap.get(String(branch.id))||0;
    const patients=patientMap.get(String(branch.id))||0;
    const achievement=target?sales/target*100:0;
    const balance=Math.max(0,target-sales);
    const required=remainingWorking>0?Math.ceil(balance/remainingWorking):balance;
    const projected=elapsedWorking>0?(sales/elapsedWorking)*totalWorking:0;
    const expected=target&&totalWorking?target*elapsedWorking/totalWorking:0;
    const pace=expected>0?sales/expected:0;
    let status='Target missing',cls='target-status-none';
    if(target>0&&sales>=target){status='Target achieved';cls='target-status-good';}
    else if(target>0&&pace>=1){status='On track';cls='target-status-good';}
    else if(target>0&&pace>=.85){status='Needs attention';cls='target-status-warn';}
    else if(target>0){status='Critical';cls='target-status-bad';}
    return {branch,target,sales,patients,achievement,balance,required,projected,status,cls,missing:!target};
  }).sort((a,b)=>b.achievement-a.achievement||b.sales-a.sales);
  const totals=rows.reduce((a,r)=>({target:a.target+r.target,sales:a.sales+r.sales,patients:a.patients+r.patients,balance:a.balance+r.balance,projected:a.projected+r.projected}),{target:0,sales:0,patients:0,balance:0,projected:0});
  const achievement=totals.target?totals.sales/totals.target*100:0;
  const targetCount=rows.filter(r=>r.target>0).length;
  const achieved=rows.filter(r=>r.target>0&&r.sales>=r.target).length;
  const critical=rows.filter(r=>r.cls==='target-status-bad').length;
  const best=[...rows].filter(r=>r.target>0).sort((a,b)=>b.achievement-a.achievement)[0];
  const fmt=n=>`${(Number(n)||0).toFixed(1)}%`;
  $('targetDashboardPeriod').textContent=`${data.month} · ${data.start} to ${data.end} · ${elapsedWorking} of ${totalWorking} working days elapsed (Sundays excluded)`;
  $('targetDashboardKpis').innerHTML=
    `<div class="stat-card"><span>Total target</span><strong>${money(totals.target)}</strong><small>${targetCount} branches with targets</small></div>`+
    `<div class="stat-card"><span>Actual sales</span><strong>${money(totals.sales)}</strong><small>${fmt(achievement)} achieved</small></div>`+
    `<div class="stat-card"><span>Target balance</span><strong>${money(totals.balance)}</strong><small>Across selected branches</small></div>`+
    `<div class="stat-card"><span>Projected month-end</span><strong>${money(totals.projected)}</strong><small>Based on elapsed working-day average</small></div>`+
    `<div class="stat-card"><span>Patients</span><strong>${totals.patients.toLocaleString('en-IN')}</strong><small>Month-to-date / selected month</small></div>`+
    `<div class="stat-card"><span>Branches achieved</span><strong>${achieved} / ${targetCount}</strong><small>${critical} branches critical</small></div>`;
  $('targetDashboardAlerts').innerHTML=`<span class="target-alert-pill target-status-good">On track / achieved: ${rows.filter(r=>r.cls==='target-status-good').length}</span><span class="target-alert-pill target-status-warn">Needs attention: ${rows.filter(r=>r.cls==='target-status-warn').length}</span><span class="target-alert-pill target-status-bad">Critical: ${critical}</span><span class="target-alert-pill target-status-none">Target missing: ${rows.filter(r=>r.missing).length}</span>`;
  $('targetDashboardRows').innerHTML=rows.map((r,i)=>`<tr><td>${i+1}</td><td><strong>${esc(r.branch.branch_name)}</strong></td><td>${esc(r.branch.network)}</td><td>${r.target?money(r.target):'—'}</td><td>${money(r.sales)}</td><td class="${r.achievement>=100?'analytics-positive':r.target?'analytics-negative':''}">${r.target?fmt(r.achievement):'—'}</td><td><div class="target-progress-cell"><div class="target-progress-track"><span style="width:${Math.min(100,Math.max(0,r.achievement))}%"></span></div><small>${r.target?fmt(r.achievement):'No target'}</small></div></td><td>${r.target?money(r.balance):'—'}</td><td>${r.target?money(r.required):'—'}</td><td>${r.target?money(r.projected):'—'}</td><td><span class="target-alert-pill ${r.cls}">${r.status}</span></td></tr>`).join('')||'<tr><td colspan="11">No active branches found.</td></tr>';
  $('targetDashboardMsg').textContent=`${rows.length} active branches · Best achievement: ${best?best.branch.branch_name+' ('+fmt(best.achievement)+')':'No targets configured'} · Projected sales are estimates, not guaranteed results. For a future month, projection uses reported sales through the selected month end.`;
}

function renderMonthlyTargetRows() {
  const allRows=window.__monthlyTargetRows||[];
  const network=$('monthlyTargetNetwork')?.value||'ALL';
  const sort=$('monthlyTargetSort')?.value||'achievement';
  const rows=allRows.filter(r=>network==='ALL'||String(r.network).toUpperCase()===network);
  const sorters={achievement:(a,b)=>b.achievement-a.achievement||b.sales-a.sales,sales:(a,b)=>b.sales-a.sales,balance:(a,b)=>b.balance-a.balance,required:(a,b)=>b.required-a.required};
  rows.sort(sorters[sort]||sorters.achievement);
  $('targetRows').innerHTML=rows.map((r,i)=>{
    const pct=Math.max(0,Number(r.achievement)||0),width=Math.min(100,pct);
    const rankClass=i===0?'monthly-rank-first':i===1?'monthly-rank-second':i===2?'monthly-rank-third':'';
    const networkClass=String(r.network).toUpperCase()==='UNOMED'?'monthly-network-unomed':'monthly-network-neethi';
    return `<tr class="monthly-target-row ${r.alertClass}"><td><span class="monthly-rank ${rankClass}">${i+1}</span></td><td><strong class="monthly-branch-name">${esc(r.branch_name)}</strong>${r.missing?' <span class="pill">Target missing</span>':''}</td><td><span class="monthly-network-tag ${networkClass}">${esc(r.network)}</span></td><td class="monthly-sales-value">${money(r.sales)}</td><td>${Number(r.patients||0).toLocaleString('en-IN')}</td><td>${money(r.target)}</td><td><div class="monthly-achievement"><div class="monthly-achievement-top"><strong>${fmtPct(pct)}</strong><small>${r.target?'of monthly target':'Target not set'}</small></div><div class="monthly-progress-track"><i class="${r.alertClass}" style="width:${width}%"></i></div></div></td><td class="monthly-balance">${money(r.balance)}</td><td class="monthly-required">${money(r.required)}</td><td><span class="monthly-status ${r.alertClass}"><i></i>${esc(r.alert)}</span></td></tr>`;
  }).join('')||'<tr><td colspan="10" class="monthly-empty">No branches found for this network.</td></tr>';
  $('targetRows').dataset.visibleCount=String(rows.length);
}


async function loadManagementExecutiveDashboard() {
  if (!profile || profile.role==='branch_staff' || !db) return;
  const month=$('execDashboardMonth').value || today.slice(0,7);
  const start=month+'-01';
  const [year,mon]=month.split('-').map(Number);
  const end=`${month}-${String(new Date(year,mon,0).getDate()).padStart(2,'0')}`;
  $('execDashboardMsg').textContent='Loading monthly sales and target records permitted for this account…';
  $('execDashboardBranches').innerHTML='<tr><td colspan="8">Loading branch performance…</td></tr>';
  try {
    let monthReports=[],from=0,pageSize=500;
    while(true) {
      const {data,error}=await db.from('daily_reports').select('branch_id,report_date,total_sales,patient_count,status')
        .gte('report_date',start).lte('report_date',end).order('report_date',{ascending:true}).range(from,from+pageSize-1);
      if(error) throw error;
      monthReports=monthReports.concat(data||[]);
      if(!data || data.length<pageSize) break;
      from+=pageSize;
    }
    const {data:targetData,error:targetError}=await db.from('branch_monthly_targets').select('branch_id,target_month,target_amount').eq('target_month',start);
    if(targetError) throw targetError;
    window.__managementExecutiveData={month,start,end,reports:monthReports,targets:targetData||[]};
    renderManagementExecutiveDashboard();
  } catch(err) {
    $('execDashboardBranches').innerHTML='<tr><td colspan="8">Could not load management dashboard.</td></tr>';
    $('execDashboardMsg').textContent=(err.message||'Dashboard query failed.')+' Check daily_reports and branch_monthly_targets access.';
  }
}
function renderManagementExecutiveDashboard() {
  const data=window.__managementExecutiveData;
  if(!data) return;
  const network=$('execDashboardNetwork').value;
  const allowed=branches.filter(b=>network==='ALL'||b.network===network);
  const ids=new Set(allowed.map(b=>String(b.id)));
  const reports=data.reports.filter(r=>ids.has(String(r.branch_id)));
  const targetMap=new Map(data.targets.map(t=>[String(t.branch_id),Number(t.target_amount||0)]));
  const sales=reports.reduce((s,r)=>s+Number(r.total_sales||0),0);
  const patients=reports.reduce((s,r)=>s+Number(r.patient_count||0),0);
  const targets=allowed.reduce((s,b)=>s+(targetMap.get(String(b.id))||0),0);
  const todayDate=data.month===today.slice(0,7)?today:data.end;
  const dailySales=reports.filter(r=>r.report_date===todayDate).reduce((s,r)=>s+Number(r.total_sales||0),0);
  const dailyPatients=reports.filter(r=>r.report_date===todayDate).reduce((s,r)=>s+Number(r.patient_count||0),0);
  const rows=allowed.map(branch=>{
    const br=reports.filter(r=>String(r.branch_id)===String(branch.id));
    const branchSales=br.reduce((s,r)=>s+Number(r.total_sales||0),0);
    const branchPatients=br.reduce((s,r)=>s+Number(r.patient_count||0),0);
    const target=targetMap.get(String(branch.id))||0;
    return {branch,sales:branchSales,patients:branchPatients,average:branchPatients?branchSales/branchPatients:0,target,achievement:target?branchSales/target*100:0};
  }).sort((a,b)=>b.sales-a.sales);
  const networkRows=['UNOMED','NEETHI'].map(name=>{
    const list=rows.filter(r=>r.branch.network===name);
    const ns=list.reduce((s,r)=>s+r.sales,0), np=list.reduce((s,r)=>s+r.patients,0), nt=list.reduce((s,r)=>s+r.target,0);
    return {name,sales:ns,patients:np,target:nt,average:np?ns/np:0,achievement:nt?ns/nt*100:0};
  }).filter(n=>network==='ALL'||n.name===network);
  $('execDashboardPeriod').textContent=`${data.month} · ${data.start} to ${data.end} · ${reports.length.toLocaleString('en-IN')} daily report records`;
  const kpis=[['Daily sales',money(dailySales),`${todayDate} · ${dailyPatients.toLocaleString('en-IN')} patients`],['Monthly sales',money(sales),`${data.month} selected period`],['Monthly patients',patients.toLocaleString('en-IN'),'Patients served'],['Average bill',money(patients?sales/patients:0),'Sales divided by patients'],['Monthly target',money(targets),`${allowed.filter(b=>targetMap.has(String(b.id))).length} branches with targets`],['Target achievement',targets?fmtPct(sales/targets*100):'—','Actual sales ÷ target']];
  $('execDashboardKpis').innerHTML=kpis.map((k,i)=>`<article class="exec-kpi exec-kpi-${i+1}"><span>${k[0]}</span><strong>${k[1]}</strong><small>${k[2]}</small></article>`).join('');
  $('execDashboardNetworks').innerHTML=networkRows.map(n=>`<article class="exec-network-card ${n.name==='NEETHI'?'exec-neethi':''}"><div><p class="eyebrow">${n.name} NETWORK</p><strong>${money(n.sales)}</strong><small>${n.patients.toLocaleString('en-IN')} patients · Average bill ${money(n.average)}</small></div><div class="exec-network-meta"><b>${n.target?fmtPct(n.achievement):'No target'}</b><small>${n.target?money(n.target)+' target':'Target not configured'}</small></div><div class="exec-network-track"><span style="width:${Math.min(100,Math.max(0,n.achievement))}%"></span></div></article>`).join('');
  const byDate=new Map(); reports.forEach(r=>byDate.set(r.report_date,(byDate.get(r.report_date)||0)+Number(r.total_sales||0)));
  const days=Array.from(byDate.entries()).sort((a,b)=>a[0].localeCompare(b[0]));
  const maxDay=Math.max(1,...days.map(x=>x[1]));
  $('execDashboardDaily').innerHTML=days.length?days.map(([date,value])=>`<div class="exec-day"><small>${date.slice(8,10)}</small><div class="exec-day-track" title="${date}: ${money(value)}"><span style="height:${Math.max(2,value/maxDay*100)}%"></span></div><b>${money(value)}</b></div>`).join(''):'<p>No daily sales records for this month.</p>';
  const best=rows[0], highestPatients=[...rows].sort((a,b)=>b.patients-a.patients)[0], lowest=[...rows].filter(r=>r.sales>0).sort((a,b)=>a.sales-b.sales)[0];
  $('execDashboardHighlights').innerHTML=[['Top sales branch',best?`${best.branch.branch_name} · ${money(best.sales)}`:'No sales data'],['Highest patient volume',highestPatients?`${highestPatients.branch.branch_name} · ${highestPatients.patients} patients`:'No patient data'],['Lowest sales among active branches',lowest?`${lowest.branch.branch_name} · ${money(lowest.sales)}`:'No sales data'],['Daily group sales',money(dailySales),`${dailyPatients.toLocaleString('en-IN')} patients on ${todayDate}`]].map(x=>`<div class="exec-highlight"><span>${x[0]}</span><strong>${x[1]}</strong>${x[2]?`<small>${x[2]}</small>`:''}</div>`).join('');
  $('execDashboardBranches').innerHTML=rows.map((r,i)=>`<tr><td>${i+1}</td><td><strong>${esc(r.branch.branch_name)}</strong></td><td>${esc(r.branch.network)}</td><td>${money(r.sales)}</td><td>${r.patients.toLocaleString('en-IN')}</td><td>${money(r.average)}</td><td>${r.target?money(r.target):'—'}</td><td>${r.target?fmtPct(r.achievement):'—'}</td></tr>`).join('')||'<tr><td colspan="8">No active branches found.</td></tr>';
  $('execDashboardMsg').textContent=`${rows.length} active branches · Best sales: ${best?best.branch.branch_name:'—'} · All figures are based on records and targets visible to the signed-in account.`;
}
function exportManagementExecutiveCSV() {
  const data=window.__managementExecutiveData;
  if(!data) { $('execDashboardMsg').textContent='Refresh the dashboard before exporting.'; return; }
  const network=$('execDashboardNetwork').value;
  const reports=data.reports;
  const rows=branches.filter(b=>network==='ALL'||b.network===network).map(b=>{
    const br=reports.filter(r=>String(r.branch_id)===String(b.id));
    const sales=br.reduce((s,r)=>s+Number(r.total_sales||0),0), patients=br.reduce((s,r)=>s+Number(r.patient_count||0),0);
    const target=Number(data.targets.find(t=>String(t.branch_id)===String(b.id))?.target_amount||0);
    return [b.branch_name,b.network,sales,patients,patients?sales/patients:0,target,target?sales/target*100:0];
  });
  const csv=[['Branch','Network','Sales','Patients','Average bill','Target','Achievement %'],...rows].map(row=>row.map(v=>'"'+String(v??'').replace(/"/g,'""')+'"').join(',')).join('\r\n');
  const blob=new Blob([csv],{type:'text/csv;charset=utf-8;'}),url=URL.createObjectURL(blob),a=document.createElement('a');
  a.href=url;a.download=`UNOMED_NEETHI_Management_${data.month}.csv`;document.body.appendChild(a);a.click();a.remove();URL.revokeObjectURL(url);
}

async function loadDailyBranchSales() {
  const date = $('dailySalesDate').value;
  const rowsEl = $('dailySalesRows');
  const summaryEl = $('dailySalesSummary');
  const msgEl = $('dailySalesMsg');

  if (!date) {
    msgEl.textContent = 'Please select a date.';
    return;
  }

  rowsEl.innerHTML = '<tr><td colspan="5">Loading daily sales...</td></tr>';
  msgEl.textContent = '';

  const { data, error } = await db
    .from('daily_reports')
    .select('branch_id,report_date,total_sales,patient_count,status')
    .eq('report_date', date);

  if (error) {
          rowsEl.innerHTML = '<tr><td colspan="5">' + esc(error.message) + '</td></tr>';
    summaryEl.innerHTML = '';
    msgEl.textContent = 'Could not load daily sales. Check database permissions.';
    return;
  }

  const reportRows = data || [];
  const branchMap = new Map(branches.map(b => [String(b.id), b]));
  const totals = { sales: 0, patients: 0 };

  const visibleBranches = profile?.role === 'branch_staff'
  ? branches.filter(branch => String(branch.id) === String(profile.branch_id))
  : branches;

const branchRows = visibleBranches.map(branch => {
    const matches = reportRows.filter(
      r => String(r.branch_id) === String(branch.id)
    );

    const sales = matches.reduce(
      (sum, r) => sum + Number(r.total_sales || 0), 0
    );

    const patients = matches.reduce(
      (sum, r) => sum + Number(r.patient_count || 0), 0
    );

    totals.sales += sales;
    totals.patients += patients;

    return {
      branch,
      sales,
      patients,
      average: patients ? sales / patients : 0,
      submitted: matches.length > 0
    };
  });

rowsEl.innerHTML = branchRows.map(r => {
  return [
    '<tr>',
    '<td>' + esc(r.branch.branch_name) + '</td>',
    '<td>' + esc(r.branch.network || '') + '</td>',
    '<td><strong>' + money(r.sales) + '</strong></td>',
    '<td>' + r.patients.toLocaleString('en-IN') + '</td>',
    '<td>' + money(r.average) + '</td>',
    '</tr>'
  ].join('');
}).join('');

summaryEl.innerHTML = [
  ['Total daily sales', money(totals.sales)],
  ['Total patients', totals.patients.toLocaleString('en-IN')],
  [
    'Branches reporting',
    branchRows.filter(r => r.submitted).length + '/' + visibleBranches.length
  ]
].map(item => {
  return '<div class="stat">' +
    '<label>' + esc(item[0]) + '</label>' +
    '<strong>' + esc(item[1]) + '</strong>' +
    '</div>';
}).join('');

msgEl.textContent = 'Daily sales for ' + date + '. Branches without a report are shown as zero; please verify missing submissions.';
}


async function renderCompliance(fallbackReports=[]) {
  if (!profile || profile.role==='branch_staff' || !db) return;
  const date=$('complianceDate')?.value || today;
  $('complianceRows').innerHTML='<tr><td colspan="8">Checking submitted reports…</td></tr>';
  const [{data,error},{data:testCountData,error:testCountError}]=await Promise.all([
    db.from('daily_reports').select('id,branch_id,report_date,total_sales,patient_count,status').eq('report_date',date),
    db.from('inventory_daily_test_counts').select('id,branch_id,count_date').eq('count_date',date)
  ]);
  if(error || testCountError) {
    const issue=error||testCountError;
    $('complianceRows').innerHTML = '<tr><td colspan="8">' + esc(issue.message) + '</td></tr>';
    $('complianceMsg').textContent='Compliance could not be verified. Check account permissions and try Refresh data.';
    return;
  }
  const dayReports=data||[];
  const rows=branches.map(b=>{
    const matches=dayReports.filter(r=>r.branch_id===b.id);
    const submitted=matches.some(r=>String(r.status||'').toLowerCase()==='submitted');
    const sales=matches.reduce((sum,r)=>sum+Number(r.total_sales||0),0);
    const patients=matches.reduce((sum,r)=>sum+Number(r.patient_count||0),0);
    const status=submitted?'Submitted':matches.length?'Needs review':'Missing';
    const cls=submitted?'alert-green':matches.length?'alert-yellow':'alert-red';
    const action=submitted?(matches.length>1?'Check multiple reports for duplicates':'No follow-up required'):matches.length?'Verify report status and correct it if needed':'Contact branch and request report submission';
    const testCountMatches=(testCountData||[]).filter(r=>String(r.branch_id)===String(b.id));
    const testCountSubmitted=testCountMatches.length>0;
    const testCountStatus=testCountSubmitted?'Submitted':'Missing';
    const testCountAction=testCountSubmitted?'Daily test counts received':'Request daily test-count submission';
    return {...b,matches:matches.length,submitted,sales,patients,status,cls,action,testCountMatches:testCountMatches.length,testCountSubmitted,testCountStatus,testCountAction};
  });
  complianceRowsCache=rows;
  complianceChecked=true;
  renderPortalNotifications();
  const submitted=rows.filter(r=>r.submitted).length, missing=rows.filter(r=>r.status==='Missing').length, review=rows.filter(r=>r.status==='Needs review').length;
  $('complianceKpis').innerHTML = [
    ['total','Total branches',rows.length,'Active branches'],
    ['submitted','Submitted',submitted,'Reports received'],
    ['review','Needs review',review,'Check report status'],
    ['missing','Missing',missing,'Follow-up required']
  ].map(k=>'<article class="compliance-kpi '+k[0]+'"><span>'+k[1]+'</span><strong>'+k[2]+'</strong><small>'+k[3]+'</small></article>').join('');
  window.__complianceReportText = [
    'DAILY REPORTING COMPLIANCE - ' + date,
    'Sales reports submitted: ' + submitted + '/' + rows.length + ' | Missing: ' + missing + ' | Needs review: ' + review,
    'Daily test consumption submitted: ' + rows.filter(r=>r.testCountSubmitted).length + '/' + rows.length + ' | Missing: ' + rows.filter(r=>!r.testCountSubmitted).length,
    ...rows.map(r => (r.branch_name || 'Branch') + ' (' + r.network + '): Sales ' + r.status + ' | Test consumption ' + r.testCountStatus + ' | Reports: ' + r.matches + ' | Sales: ' + money(r.sales) + ' | Patients: ' + r.patients + ' | ' + r.action + '; ' + r.testCountAction)
  ].join('\n');
  renderComplianceTable();
  $('complianceMsg').textContent = 'Compliance checked for ' + date + '. Status is based on records visible to your signed-in account.';
}

function renderComplianceTable() {
  const query=String($('complianceSearch')?.value||'').trim().toLowerCase();
  const rows=complianceRowsCache.filter(r=>{
    const network=String(r.network||'').toUpperCase();
    const networkMatch=complianceNetworkFilter==='ALL'||network===complianceNetworkFilter;
    const nameMatch=String(r.branch_name||'').toLowerCase().includes(query);
    return networkMatch&&nameMatch;
  });
  $('complianceVisibleCount').textContent='Showing '+rows.length+' of '+complianceRowsCache.length+' branches';
  $('complianceRows').innerHTML=rows.map(r=>'<tr class="compliance-row '+(r.status==='Submitted'?'is-submitted':r.status==='Missing'?'is-missing':'is-review')+'">'+
    '<td><strong>'+esc(r.branch_name||'Branch')+'</strong></td>'+ '<td><span class="compliance-network '+(String(r.network||'').toUpperCase()==='NEETHI'?'neethi':'unomed')+'">'+esc(r.network||'')+'</span></td>'+ '<td><span class="compliance-status '+(r.status==='Submitted'?'good':r.status==='Missing'?'bad':'warn')+'"><i></i>'+esc(r.status)+'</span></td>'+ '<td>'+r.matches+'</td>'+ '<td>'+money(r.sales)+'</td>'+ '<td>'+Number(r.patients||0).toLocaleString('en-IN')+'</td>'+ '<td><span class="compliance-status '+(r.testCountSubmitted?'good':'bad')+'"><i></i>'+esc(r.testCountStatus)+'</span></td>'+ '<td class="compliance-action">'+esc(r.action)+'<br><small>'+esc(r.testCountAction)+'</small></td></tr>').join('')||'<tr><td colspan="8" class="compliance-empty">No branches match these filters.</td></tr>';
}
function copyComplianceSummary() {
  const text=window.__complianceReportText||'';
  if(!text){$('complianceMsg').textContent='Generate the compliance view first.';return;}
  navigator.clipboard.writeText(text).then(()=>{$('complianceMsg').textContent='Compliance summary copied. Paste it into your management group.';}).catch(()=>{$('complianceMsg').textContent='Clipboard access was blocked. Select and copy the summary manually.';});
}

async function loadBranchTargetEditor() {
  if (profile?.role !== 'admin') return;
  const month = $('branchTargetMonth').value;
  if (!month) return;
  $('branchTargetAdminRows').innerHTML = '<tr><td colspan="3">Loading targets…</td></tr>';
  try {
    const {data, error} = await db.from('branch_monthly_targets').select('branch_id,target_amount,target_month').eq('target_month', month + '-01');
    if (error) throw error;
    window.__branchTargetEditorValues = new Map((data||[]).map(x => [String(x.branch_id), Number(x.target_amount||0)]));
    renderBranchTargetEditorRows();
  } catch (err) {
      $('branchTargetAdminRows').innerHTML = '<tr><td colspan="3">' + esc(err.message || 'Could not load targets') + '</td></tr>';
    msg('branchTargetAdminMsg', err.message || 'Could not load targets.');
  }
}
function renderBranchTargetEditorRows() {
  if (profile?.role !== 'admin') return;
  const network = $('branchTargetNetwork').value;
  const vals = window.__branchTargetEditorValues || new Map();
  const list = branches.filter(b => network === 'ALL' || b.network === network).sort((a,b)=>String(a.network).localeCompare(String(b.network))||String(a.branch_name).localeCompare(String(b.branch_name)));
   $('branchTargetAdminRows').innerHTML = list.map(b => '<tr><td>' + esc(b.network) + '</td><td>' + esc(b.branch_name) + '</td><td><input class="branch-target-value" data-branch-id="' + esc(b.id) + '" type="number" min="0" step="1" value="' + (vals.get(String(b.id)) || 0) + '"></td></tr>').join('');  updateBranchTargetTotal();
  $('branchTargetAdminRows').querySelectorAll('.branch-target-value').forEach(el => el.addEventListener('input', updateBranchTargetTotal));
}
function updateBranchTargetTotal() {
  const total = [...document.querySelectorAll('.branch-target-value')].reduce((s,e)=>s+Math.max(0,Number(e.value)||0),0);
  $('branchTargetAdminTotal').textContent = 'Visible branches total: ' + money(total);
}
async function saveBranchTargets() {
  if (profile?.role !== 'admin') { msg('branchTargetAdminMsg','Only Super Admin can edit branch targets.'); return; }
  const month = $('branchTargetMonth').value;
  if (!month) { msg('branchTargetAdminMsg','Select a month first.'); return; }
  const rows = [...document.querySelectorAll('.branch-target-value')];
  if (rows.some(e => !Number.isFinite(Number(e.value)) || Number(e.value)<0)) { msg('branchTargetAdminMsg','Enter valid non-negative target amounts.'); return; }
  const payload = rows.map(e=>({branch_id:Number(e.dataset.branchId),target_month:month+'-01',target_amount:Number(e.value),updated_by:user.id,updated_at:new Date().toISOString()}));
  if (!payload.length) { msg('branchTargetAdminMsg','No branches to save.'); return; }
  $('saveBranchTargets').disabled = true;
  try {
    const {error} = await db.from('branch_monthly_targets').upsert(payload,{onConflict:'branch_id,target_month'});
    if (error) throw error;
    msg('branchTargetAdminMsg','Monthly targets saved successfully.',true);
    await loadBranchTargetEditor();
    await generateManagementReport();
  } catch(err) { msg('branchTargetAdminMsg',err.message||'Could not save targets. Check table permissions.'); }
  finally { $('saveBranchTargets').disabled = false; }
}

async function renderTargets(monthReports) {
  const isStaff=profile.role==='branch_staff';
  show('targetSection',!isStaff);
  show('branchDailyTargetSection',isStaff);
  const targetMonth=monthStart();
  let targetQuery=db.from('branch_monthly_targets').select('branch_id,target_month,target_amount').eq('target_month',targetMonth);
  if(isStaff) targetQuery=targetQuery.eq('branch_id',profile.branch_id);
  const {data:targetData,error}=await targetQuery;
  if (error) {
    if (isStaff) {
      ['branchMonthlyTarget','branchMtdSales','branchBalanceTarget','branchRequiredDaily'].forEach(id => $(id).textContent = '—');
      $('branchDailyTargetNote').textContent = 'Could not load target: ' + error.message;
    } else {
      $('targetRows').innerHTML = '<tr><td colspan="10">' + esc(error.message) + '</td></tr>';
      $('targetMeta').textContent = 'Could not load monthly targets.';
    }
    return;
  }
  targets=targetData||[];
  const salesByBranch=new Map(),patientsByBranch=new Map();
  monthReports.forEach(r=>{salesByBranch.set(r.branch_id,(salesByBranch.get(r.branch_id)||0)+Number(r.total_sales||0));patientsByBranch.set(r.branch_id,(patientsByBranch.get(r.branch_id)||0)+Number(r.patient_count||0));});
  if(isStaff) {
    const own=targets.find(t=>String(t.branch_id)===String(profile.branch_id));
    const target=Number(own?.target_amount||0);
    const branchReports=(monthReports||[]).filter(r=>String(r.branch_id)===String(profile.branch_id));
    const sales=branchReports.reduce((sum,r)=>sum+Number(r.total_sales||0),0);
    const patients=branchReports.reduce((sum,r)=>sum+Number(r.patient_count||0),0);
    const todaySales=branchReports.filter(r=>r.report_date===today).reduce((sum,r)=>sum+Number(r.total_sales||0),0);
    const balance=Math.max(target-sales,0), days=workingDaysRemaining(), elapsed=workingDaysElapsed();
    const required=days>0?Math.ceil(balance/days):balance;
    const achievement=target>0?sales/target*100:0;
    const expected=target>0&&elapsed>0?target*elapsed/Math.max(countWorkingDays(monthStart(),monthEnd()),1):0;
    const paceRatio=expected>0?sales/expected:0;
    const state=branchPaceState(paceRatio,target>0&&sales>=target);
    const todayPct=required>0?Math.min(100,todaySales/required*100):(todaySales>0?100:0);
    const todayGap=Math.max(required-todaySales,0);
    $('branchMonthlyTarget').textContent=own?money(target):'Not set';
    $('branchMtdSales').textContent=money(sales);
    $('branchBalanceTarget').textContent=own?money(balance):'—';
    $('branchRequiredDaily').textContent=own?money(required):'—';
    $('branchTodaySales').textContent=money(todaySales);
    const patientsEl = $('branchPatients');
if (patientsEl) {
    patientsEl.textContent = patients.toLocaleString('en-IN');
}
    $('branchAchievement').textContent=own?fmtPct(achievement):'—';
    const requiredHeroEl = $('branchRequiredDailyHero');
if (requiredHeroEl) {
    requiredHeroEl.textContent = own ? money(required) : 'Target not set';
}
    const workingDaysEl = $('branchWorkingDays');
if (workingDaysEl) {
    workingDaysEl.textContent = days + ' working days left';
}

const workingDaysValueEl = $('branchWorkingDaysValue');
if (workingDaysValueEl) {
    workingDaysValueEl.textContent = String(days);
}
    const performanceBadgeEl = $('branchPerformanceBadge');
if (performanceBadgeEl) {
    performanceBadgeEl.textContent = own ? state.badge : '⚠️ Target missing';
}
    const targetEmojiEl = $('branchTargetEmoji');
if (targetEmojiEl) targetEmojiEl.textContent = own ? state.emoji : '⚠️';

const targetHeroEl = $('branchTargetHero');
if (targetHeroEl) targetHeroEl.className = 'target-hero ' + (own ? state.cls : 'pace-red');

const progressPctEl = $('branchTodayProgressLabel');
if (progressPctEl) {
    progressPctEl.textContent = own ? fmtPct(todayPct) : '—';
}

const gaugePctEl = $('branchTodayProgress');
if (gaugePctEl) {
    gaugePctEl.textContent = own ? fmtPct(todayPct) : '—';
}

const progressBarEl = $('branchTodayProgressBar');
if (progressBarEl) progressBarEl.style.width = (own ? todayPct : 0) + '%';

const gapEl = $('branchTodayGap');
if (gapEl) gapEl.textContent = !own
  ? 'Please contact management to set your monthly target.'
  : todayGap > 0
    ? `⚡ ${money(todayGap)} more needed today`
    : 'Daily target achieved!';

const noteEl = $('branchDailyTargetNote');
if (noteEl) noteEl.textContent = !own
  ? 'Your monthly target has not been set. Please contact management.'
  : state.message;

const dateEl = $('branchDailyTargetDate');
if (dateEl) dateEl.textContent = targetMonth.slice(0,7) + ' · ' + days + ' working day(s) remaining, Sundays excluded';
    
const trend = document.getElementById('branchDailyTrend');

const [yy, mm, dd] = today.split('-').map(Number);
const end = new Date(yy, mm - 1, dd);
const start = new Date(yy, mm - 1, dd - 6);
const trendRows = [];

for (let dt = new Date(start); dt <= end; dt.setDate(dt.getDate() + 1)) {
    const key = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;

    const value = branchReports
        .filter(r => String(r.report_date).slice(0, 10) === key)
        .reduce((sum, r) => sum + Number(r.total_sales || 0), 0);

    trendRows.push({ key, value });
}

const maxValue = Math.max(1, ...trendRows.map(x => x.value));

if (trend) {
    trend.innerHTML = `
        <div class="branch-week-trend">
            ${trendRows.map(({key, value}) => `
                <div class="branch-week-day">
                    <strong>${money(value)}</strong>
                    <div class="branch-week-bar-area">
                        <div class="branch-week-bar"
                            style="height:${value > 0 ? Math.max(3, value / maxValue * 100) : 0}%">
                        </div>
                    </div>
                    <span>${key.slice(8,10)}/${key.slice(5,7)}</span>
                </div>
            `).join('')}
        </div>
    `;
}

    return;
  }
  targets=targetData||[];
  const now=new Date();
  const daysInMonth=new Date(now.getFullYear(),now.getMonth()+1,0).getDate();
  const elapsedDays=Math.max(1,now.getDate());
const remainingCalendarDays=Math.max(1,daysInMonth-now.getDate()+1);
  const rows=branches.map(b=>{
    const targetRow=targets.find(t=>t.branch_id===b.id); const target=Number(targetRow?.target_amount||0); const sales=Number(salesByBranch.get(b.id)||0); const pat=Number(patientsByBranch.get(b.id)||0);
    const achievement=target?sales/target*100:0;
    const expectedSales=target*elapsedDays/daysInMonth;
    const paceRatio=expectedSales?sales/expectedSales:0;
    let alert = 'No target';
let alertClass = 'alert-none';
let advice = 'Set a monthly target';

if (target > 0 && sales >= target) {
  alert = 'Target achieved';
  alertClass = 'alert-green';
  advice = 'Maintain service and sales quality';
} else if (target > 0 && paceRatio >= 1) {
  alert = 'On track';
  alertClass = 'alert-green';
  advice = 'Maintain current pace';
} else if (target > 0 && paceRatio >= 0.85) {
  alert = 'Needs attention';
  alertClass = 'alert-yellow';
  advice = 'Review daily follow-up';
} else if (target > 0) {
  alert = 'Critical';
  alertClass = 'alert-red';
  advice = 'Prepare a recovery plan';
}

if(target > 0 && sales >= target){
  alert='Target achieved';
  alertClass='alert-green';
  advice='Maintain service and sales quality';
}
else if(target > 0 && paceRatio >= 1){
  alert='On track';
  alertClass='alert-green';
  advice='Maintain current pace';
}
else if(target > 0 && paceRatio >= 0.85){
  alert='Needs attention';
  alertClass='alert-yellow';
  advice='Review daily follow-up';
}
else if(target > 0){
  alert='Critical';
  alertClass='alert-red';
  advice='Prepare a recovery plan';
}
return {...b,target,sales,patients:pat,achievement,balance:Math.max(target-sales,0),required:Math.ceil(Math.max(target-sales,0)/remainingCalendarDays),missing:!targetRow,alert,alertClass,advice};
  }).sort((a,b)=>b.achievement-a.achievement || b.sales-a.sales);
  const networks=['UNOMED','NEETHI'];
  const totalsByNetwork=networks.map(network=>{const arr=rows.filter(r=>r.network===network);return {network,target:arr.reduce((s,r)=>s+r.target,0),sales:arr.reduce((s,r)=>s+r.sales,0),patients:arr.reduce((s,r)=>s+r.patients,0),missing:arr.filter(r=>r.missing).length};});
  const groupTarget=rows.reduce((s,r)=>s+r.target,0),groupSales=rows.reduce((s,r)=>s+r.sales,0),groupPatients=rows.reduce((s,r)=>s+r.patients,0);
  window.__managementReportData={rows,groupTarget,groupSales,groupPatients,unomed:networks.find(n=>n==='UNOMED'),neethi:networks.find(n=>n==='NEETHI'),targetMonth};
  show('executiveSection', !isStaff);
  const net=(name)=>totalsByNetwork.find(n=>n.network===name)||{sales:0,target:0,patients:0};
  const un=net('UNOMED'), ne=net('NEETHI');
$('unomedExecSales').textContent = money(un.sales);
$('unomedExecMeta').textContent = money(un.target) + ' target · ' + (un.target ? fmtPct(un.sales / un.target * 100) : '0.0%');
$('neethiExecSales').textContent = money(ne.sales);
$('neethiExecMeta').textContent = money(ne.target) + ' target · ' + (ne.target ? fmtPct(ne.sales / ne.target * 100) : '0.0%');
$('unomedExecBar').style.width = Math.min(100, un.target ? un.sales / un.target * 100 : 0) + '%';
$('neethiExecBar').style.width = Math.min(100, ne.target ? ne.sales / ne.target * 100 : 0) + '%';
const alertCounts={green:rows.filter(r=>r.alertClass==='alert-green').length,yellow:rows.filter(r=>r.alertClass==='alert-yellow').length,red:rows.filter(r=>r.alertClass==='alert-red').length,none:rows.filter(r=>r.alertClass==='alert-none').length};
$('targetMeta').textContent = targetMonth.slice(0, 7) + ' · ' + rows.filter(r => !r.missing).length + '/' + branches.length + ' branch targets loaded.';
    window.__monthlyTargetRows = rows;
    $('monthlyTargetNetwork').value = 'ALL';
    $('monthlyTargetSort').value = 'achievement';
    $('alertSummary').innerHTML =
      '<div class="monthly-alert-card monthly-alert-green"><span class="monthly-alert-icon">✓</span><div><strong>' + alertCounts.green + '</strong><span>On track / achieved</span></div></div>' +
      '<div class="monthly-alert-card monthly-alert-yellow"><span class="monthly-alert-icon">!</span><div><strong>' + alertCounts.yellow + '</strong><span>Needs attention</span></div></div>' +
      '<div class="monthly-alert-card monthly-alert-red"><span class="monthly-alert-icon">⚠</span><div><strong>' + alertCounts.red + '</strong><span>Critical branches</span></div></div>' +
      '<div class="monthly-alert-card monthly-alert-neutral"><span class="monthly-alert-icon">◎</span><div><strong>' + alertCounts.none + '</strong><span>Targets missing</span></div></div>';
    renderMonthlyTargetRows();

    const summary = totalsByNetwork.map(n =>
      n.network + ': sales ' + money(n.sales) + ' / target ' + money(n.target) +
      ' (' + (n.target ? fmtPct(n.sales / n.target * 100) : '0.0%') + ' achievement)'
    ).join(' · ');

  $('targetMsg').textContent =
    summary + ' · GROUP: ' + money(groupSales) +
    ' / ' + money(groupTarget) + ' (' +
    (groupTarget ? fmtPct(groupSales / groupTarget * 100) : '0.0%') +
    ' achievement)';

}


function broadcastCanManage(){return ['admin','management'].includes(String(profile?.role||'').toLowerCase());}
function populateBroadcastBranchOptions(){
  const host=$('broadcastBranchOptions');if(!host)return;
  host.innerHTML=(branches||[]).filter(b=>b.active!==false).map(b=>`<label><input type="checkbox" value="${b.id}"> ${esc(b.network)} · ${esc(b.branch_name)}</label>`).join('');
}
function broadcastEscape(s){return esc(String(s||''));}
function broadcastCurrentAudience(item){
  const ids=Array.isArray(item.audience_branch_ids)?item.audience_branch_ids.map(String):[];
  return !ids.length || profile?.role!=='branch_staff' || ids.includes(String(profile?.branch_id));
}
function broadcastVisibleNow(item){
  const nowTs=Date.now(), start=item.starts_at?new Date(item.starts_at).getTime():0, end=item.ends_at?new Date(item.ends_at).getTime():Infinity;
  return item.published===true && start<=nowTs && end>=nowTs && broadcastCurrentAudience(item);
}
async function loadBroadcastDisplay(){
  if(!db)return;
  const panel=$('broadcastOverview'),stage=$('broadcastOverviewStage');
  if(!panel||!stage)return;
  try{
    // Avoid ordering by optional/generated columns: some live deployments may not yet have them.
    const {data,error}=await db.from('broadcast_announcements')
      .select('id,title,message,content_type,priority,media_url,media_type,audience_branch_ids,starts_at,ends_at,display_seconds,created_at,published')
      .eq('published',true)
      .order('created_at',{ascending:false})
      .limit(100);
    if(error)throw error;
    const now=Date.now();
    const branchId=profile?.branch_id==null?null:String(profile.branch_id);
    broadcastItemsCache=(data||[])
      .filter(item=>{
        const from=item.starts_at?new Date(item.starts_at).getTime():0;
        const until=item.ends_at?new Date(item.ends_at).getTime():Infinity;
        const audience=Array.isArray(item.audience_branch_ids)?item.audience_branch_ids.map(String):[];
        const audienceMatch=audience.length===0 || (branchId!==null && audience.includes(branchId));
        return item.published===true && from<=now && until>=now && audienceMatch;
      })
      .sort((a,b)=>{
        const rank={emergency:3,important:2,normal:1};
        return (rank[b.priority]||1)-(rank[a.priority]||1) ||
          new Date(b.created_at||0)-new Date(a.created_at||0);
      });
    broadcastActiveIndex=0;
    renderBroadcastDisplay();
  }catch(error){
    console.error('Broadcast display load failed:',error);
    // Show a useful diagnostic on the branch Overview instead of failing silently.
    panel.classList.remove('hidden');
    stage.innerHTML=`<div class="broadcast-empty"><strong>Announcements temporarily unavailable</strong><span>${broadcastEscape(error?.message||'Unable to load announcements. Please refresh or contact Admin.')}</span></div>`;
    const ticker=$('broadcastTickerText');if(ticker)ticker.textContent='Broadcast connection needs attention.';
  }
}
function renderBroadcastDisplay(){
  const panel=$('broadcastOverview'),stage=$('broadcastOverviewStage');if(!panel||!stage)return;
  const items=broadcastItemsCache;
  if(!items.length){panel.classList.add('hidden');if(broadcastTimer){clearTimeout(broadcastTimer);broadcastTimer=null;}return;}
  panel.classList.remove('hidden');
  if(broadcastActiveIndex>=items.length)broadcastActiveIndex=0;
  const item=items[broadcastActiveIndex];
  const media=item.media_url?(item.media_type?.startsWith('video')?`<video class="broadcast-media" src="${broadcastEscape(item.media_url)}" autoplay muted playsinline controls></video>`:`<img class="broadcast-media" src="${broadcastEscape(item.media_url)}" alt="${broadcastEscape(item.title)}">`):'';
  const kind=item.priority==='emergency'||item.content_type==='alert'?'EMERGENCY ALERT':item.content_type==='service'?'NEW SERVICE':String(item.content_type||'UPDATE').replaceAll('_',' ').toUpperCase();
  stage.innerHTML=`<div class="broadcast-slide ${item.priority==='emergency'?'is-emergency':''}"><div class="broadcast-slide-copy"><span class="broadcast-slide-tag">${broadcastEscape(kind)}</span><h2>${broadcastEscape(item.title)}</h2><p>${broadcastEscape(item.message).replace(/\n/g,'<br>')}</p><small>${item.priority==='emergency'?'PLEASE TAKE IMMEDIATE NOTE':'UNOMED + NEETHI · NETWORK COMMUNICATION'}</small></div>${media?`<div class="broadcast-slide-media">${media}</div>`:''}</div>`;
  $('broadcastOverviewCounter').textContent=`${broadcastActiveIndex+1} / ${items.length} · ${kind}`;
  const ticker=$('broadcastTickerText');if(ticker)ticker.textContent=`${item.title} — ${item.message}`;
  if(broadcastTimer)clearTimeout(broadcastTimer);
  const duration=Math.max(5,Math.min(60,Number(item.display_seconds)||12))*1000;
  broadcastTimer=setTimeout(()=>{broadcastActiveIndex=(broadcastActiveIndex+1)%broadcastItemsCache.length;renderBroadcastDisplay();},duration);
}
async function loadBroadcastStudio(){
  if(!broadcastCanManage())return;
  populateBroadcastBranchOptions();
  const host=$('broadcastLibraryRows');if(!host)return;
  host.innerHTML='<p>Loading announcements…</p>';
  const {data,error}=await db.from('broadcast_announcements').select('*').order('created_at',{ascending:false}).limit(200);
  if(error){host.innerHTML=`<p class="broadcast-error">${broadcastEscape(error.message)}</p>`;return;}
  host.innerHTML=(data||[]).map(x=>`<div class="broadcast-library-row"><div><strong>${broadcastEscape(x.title)}</strong><small>${broadcastEscape(x.content_type)} · ${broadcastEscape(x.priority)} · ${x.published?'Published':'Draft'} · ${new Date(x.starts_at).toLocaleString('en-IN')}</small></div><span class="broadcast-status ${x.published?'published':'draft'}">${x.published?'LIVE':'DRAFT'}</span><button type="button" class="secondary" data-broadcast-toggle="${x.id}" data-published="${x.published?'true':'false'}">${x.published?'Unpublish':'Publish'}</button><button type="button" class="secondary" data-broadcast-delete="${x.id}">Delete</button></div>`).join('')||'<p>No announcements yet. Create your first broadcast above.</p>';
}
function broadcastUpdatePreview(){
  const title=$('broadcastTitle')?.value.trim()||'Your headline will appear here',message=$('broadcastMessage')?.value.trim()||'Your announcement message will appear here.',type=$('broadcastType')?.value||'message',priority=$('broadcastPriority')?.value||'normal';
  const box=$('broadcastComposerPreview');if(!box)return;
  box.className=`broadcast-composer-preview ${priority==='emergency'?'is-emergency':''}`;
  box.innerHTML=`<span class="broadcast-preview-label">${broadcastEscape(priority==='emergency'?'EMERGENCY ALERT':type.toUpperCase())}</span><h3>${broadcastEscape(title)}</h3><p>${broadcastEscape(message)}</p>`;
}
function broadcastVisualBrief(){
  const title=$('broadcastTitle')?.value.trim(),message=$('broadcastMessage')?.value.trim();if(!title||!message){$('broadcastFormMsg').textContent='Enter a title and message first.';return;}
  const type=$('broadcastType').value;
  $('broadcastAiOutput').value=`Create a premium, high-resolution 16:9 digital signage visual for UNOMED + NEETHI healthcare network. Main headline: "${title}". Core information: "${message}". Content format: ${type}. Use a polished medical-corporate visual language, clear typography, strong contrast, elegant clinical imagery, navy/teal palette with restrained brand red accents, generous whitespace, and a clear visual hierarchy. Keep all wording accurate and do not invent medical claims, test availability, prices, dates or contact details. Ensure the message is readable on a large TV display.`;
  $('broadcastFormMsg').textContent='AI visual brief prepared. Use it with your approved image/video generator, then upload the result.';
}
async function submitBroadcast(event){
  event.preventDefault();if(!broadcastCanManage()||broadcastUploadBusy)return;
  const title=$('broadcastTitle').value.trim(),message=$('broadcastMessage').value.trim(),file=$('broadcastMedia').files?.[0]||null;
  const starts=new Date($('broadcastStarts').value),ends=new Date($('broadcastEnds').value);
  if(!title||!message){$('broadcastFormMsg').textContent='Enter a title and message.';return;}
  if(!Number.isFinite(starts.getTime())||!Number.isFinite(ends.getTime())||ends<=starts){$('broadcastFormMsg').textContent='Choose a valid display period.';return;}
  const audience=$('broadcastAudience').value;const selected=[...document.querySelectorAll('#broadcastBranchOptions input:checked')].map(x=>Number(x.value));
  if(audience==='selected'&&!selected.length){$('broadcastFormMsg').textContent='Select at least one branch.';return;}
  if(file&&file.size>100*1024*1024){$('broadcastFormMsg').textContent='Media file must be 100 MB or smaller.';return;}
  broadcastUploadBusy=true;$('broadcastPublishBtn').disabled=true;$('broadcastFormMsg').textContent='Publishing…';
  try{
    let mediaUrl=null,mediaType=null;
    if(file){
      const safe=file.name.replace(/[^a-zA-Z0-9._-]/g,'_'),path=`${user.id}/${Date.now()}-${safe}`;
      const {data:up,error:upErr}=await db.storage.from('broadcast-media').upload(path,file,{cacheControl:'3600',upsert:false,contentType:file.type});
      if(upErr)throw upErr;
      const {data:pub}=db.storage.from('broadcast-media').getPublicUrl(up.path);mediaUrl=pub.publicUrl;mediaType=file.type;
    }
    const payload={title,message,content_type:$('broadcastType').value,priority:$('broadcastPriority').value,media_url:mediaUrl,media_type:mediaType,audience_branch_ids:audience==='all'?[]:selected,starts_at:starts.toISOString(),ends_at:ends.toISOString(),display_seconds:Number($('broadcastDuration').value)||12,published:true,created_by:user.id};
    const {error}=await db.from('broadcast_announcements').insert(payload);if(error)throw error;
    $('broadcastForm').reset();$('broadcastAiOutput').value='';$('broadcastBranchTargets').classList.add('hidden');broadcastUpdatePreview();
    $('broadcastFormMsg').textContent='Announcement published successfully.';await loadBroadcastStudio();await loadBroadcastDisplay();
  }catch(err){$('broadcastFormMsg').textContent=err.message||'Unable to publish announcement.';}
  finally{broadcastUploadBusy=false;$('broadcastPublishBtn').disabled=false;}
}
function initBroadcastModule(){
  $('broadcastForm')?.addEventListener('submit',submitBroadcast);
  ['broadcastTitle','broadcastMessage','broadcastType','broadcastPriority'].forEach(id=>$(id)?.addEventListener('input',broadcastUpdatePreview));
  $('broadcastAiBrief')?.addEventListener('click',broadcastVisualBrief);
  $('broadcastAudience')?.addEventListener('change',e=>$('broadcastBranchTargets').classList.toggle('hidden',e.target.value!=='selected'));
  $('broadcastRefresh')?.addEventListener('click',()=>loadBroadcastStudio());
  $('broadcastLibraryRows')?.addEventListener('click',async e=>{
    const t=e.target.closest('[data-broadcast-toggle]');const d=e.target.closest('[data-broadcast-delete]');
    if(t){const next=t.dataset.published!=='true';const {error}=await db.from('broadcast_announcements').update({published:next}).eq('id',t.dataset.broadcastToggle);if(error){$('broadcastFormMsg').textContent=error.message;return;}await loadBroadcastStudio();await loadBroadcastDisplay();}
    if(d&&confirm('Delete this announcement?')){const {error}=await db.from('broadcast_announcements').delete().eq('id',d.dataset.broadcastDelete);if(error){$('broadcastFormMsg').textContent=error.message;return;}await loadBroadcastStudio();await loadBroadcastDisplay();}
  });
  $('broadcastStarts').value=new Date(Date.now()-new Date().getTimezoneOffset()*60000).toISOString().slice(0,16);
  $('broadcastEnds').value=new Date(Date.now()+7*86400000-new Date().getTimezoneOffset()*60000).toISOString().slice(0,16);
  broadcastUpdatePreview();
}

function renderOverviewSalesChart(rows, staff=false){
  const host=$('overviewTrend');if(!host)return;
  const width=920,height=270,left=66,right=22,top=22,bottom=42,plotW=width-left-right,plotH=height-top-bottom;
  const series=staff?[{key:'group',name:'Your branch',color:'#16a085'}]:[
    {key:'group',name:'Group total',color:'#163b67'},
    {key:'unomed',name:'UNOMED',color:'#2877c7'},
    {key:'neethi',name:'NEETHI',color:'#d12c59'}
  ];
  const maxValue=Math.max(0,...rows.flatMap(r=>staff?[r.total]:[r.total,r.unomed,r.neethi]));
  const ceiling=maxValue>0?Math.ceil(maxValue/10000)*10000:10000;
  const x=i=>left+(rows.length<=1?plotW/2:i*plotW/(rows.length-1));
  const y=v=>top+plotH-(Math.max(0,v)/ceiling)*plotH;
  const compact=v=>v>=100000?`₹${(v/100000).toFixed(v>=1000000?0:1)}L`:v>=1000?`₹${(v/1000).toFixed(0)}k`:`₹${Math.round(v)}`;
  const grid=[0,.25,.5,.75,1].map(f=>{const val=ceiling*f,yy=top+plotH-f*plotH;return `<g class="ov-chart-grid"><line x1="${left}" y1="${yy}" x2="${width-right}" y2="${yy}"/><text x="${left-10}" y="${yy+4}" text-anchor="end">${compact(val)}</text></g>`;}).join('');
  const xLabels=rows.map((r,i)=>{const showLabel=rows.length<=14||i===0||i===rows.length-1||i%Math.ceil(rows.length/7)===0;return showLabel?`<text class="ov-chart-xlabel" x="${x(i)}" y="${height-13}" text-anchor="middle">${r.key.slice(8)}</text>`:'';}).join('');
  const lines=series.map(s=>{
    const visible=overviewChartVisible[s.key]!==false;
    if(!visible)return '';
    const vals=rows.map(r=>s.key==='group'?(staff?r.total:r.total):r[s.key]);
    const path=vals.map((v,i)=>`${i?'L':'M'} ${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(' ');
    const area=`${path} L ${x(rows.length-1)} ${top+plotH} L ${x(0)} ${top+plotH} Z`;
    const dots=vals.map((v,i)=>`<circle class="ov-chart-point" cx="${x(i)}" cy="${y(v)}" r="4" fill="${s.color}"><title>${rows[i].key} · ${s.name}: ${money(v)}</title></circle>`).join('');
    return `<g class="ov-chart-series ov-${s.key}"><path class="ov-chart-area" d="${area}" fill="${s.color}"/><path class="ov-chart-line" d="${path}" stroke="${s.color}"/>${dots}</g>`;
  }).join('');
  const legend=series.map(s=>{const active=overviewChartVisible[s.key]!==false;return `<button type="button" class="ov-chart-legend ${active?'is-active':'is-muted'}" data-overview-series="${s.key}" aria-pressed="${active}"><i style="--series-color:${s.color}"></i>${s.name}</button>`;}).join('');
  const noData=maxValue===0?'<div class="ov-chart-empty">No sales recorded in this period yet</div>':'';
  host.innerHTML=`<div class="ov-chart-shell"><div class="ov-chart-topline"><div class="ov-chart-legend-wrap">${legend}</div><span class="ov-chart-hint">INTERACTIVE · HOVER FOR DETAILS</span></div><div class="ov-chart-canvas"><svg class="ov-sales-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="Daily sales trend chart">${grid}${lines}${xLabels}</svg>${noData}</div></div>`;
}

function renderOverview() {
  const staff=profile?.role==='branch_staff';
  const monthKey=$('performanceMonth')?.value || today.slice(0,7);
  const branchMap=new Map(branches.map(b=>[String(b.id),b]));
  const source=(overviewReports||[]).filter(r=>r.report_date && r.report_date.startsWith(monthKey));
  const visibleBranches=staff?branches.filter(b=>String(b.id)===String(profile.branch_id)):branches;
  const branchRows=visibleBranches.map(b=>{
    const rows=source.filter(r=>String(r.branch_id)===String(b.id));
    const sales=rows.reduce((a,r)=>a+Number(r.total_sales||0),0);
    const patients=rows.reduce((a,r)=>a+Number(r.patient_count||0),0);
    const targetRow=(targets||[]).find(t=>String(t.branch_id)===String(b.id));
    const target=Number(targetRow?.target_amount||0);
    return {...b,sales,patients,target,achievement:target?sales/target*100:0,reports:rows.length};
  }).sort((a,b)=>b.sales-a.sales);
  const totalSales=branchRows.reduce((a,r)=>a+r.sales,0);
  const totalPatients=branchRows.reduce((a,r)=>a+r.patients,0);
  const totalTarget=branchRows.reduce((a,r)=>a+r.target,0);
  const achievement=totalTarget?totalSales/totalTarget*100:0;
  // Build network totals before rendering the Overview network cards.
  // The previous chart update referenced `nets` without defining it, which
  // stopped renderOverview before the sales chart could be drawn.
  const networkTotals=new Map();
  branchRows.forEach(b=>{
    const name=String(b.network||'Other').trim().toUpperCase();
    if(!networkTotals.has(name))networkTotals.set(name,{name,count:0,sales:0,target:0,patients:0});
    const n=networkTotals.get(name);
    n.count+=1;
    n.sales+=Number(b.sales||0);
    n.target+=Number(b.target||0);
    n.patients+=Number(b.patients||0);
  });
  const nets=Array.from(networkTotals.values()).sort((a,b)=>a.name.localeCompare(b.name));
  const todaySales=(overviewReports||[]).filter(r=>r.report_date===today && (staff?String(r.branch_id)===String(profile.branch_id):true)).reduce((a,r)=>a+Number(r.total_sales||0),0);
  const avgBill=totalPatients?totalSales/totalPatients:0;
  const branchLabel=staff?(branchRows[0]?.branch_name||'Your branch'):'UNOMED + NEETHI Group';
  $('overviewGreeting').textContent=staff?'YOUR BRANCH COMMAND CENTRE':'MANAGEMENT COMMAND CENTRE';
  $('overviewHeroTitle').textContent=staff?`Welcome, ${profile.full_name?.split(' ')[0]||'Team'}!`:'Business performance at a glance';
  $('overviewHeroSub').textContent=`${branchLabel} · ${monthKey} · Data visible to your signed-in account`;
  $('overviewRolePill').textContent=String(profile?.role||'portal').replaceAll('_',' ').toUpperCase();
  const prevVisible=(overviewPreviousReports||[]).filter(r=>!staff||String(r.branch_id)===String(profile.branch_id));
  const prevSales=prevVisible.reduce((a,r)=>a+Number(r.total_sales||0),0);
  const prevPatients=prevVisible.reduce((a,r)=>a+Number(r.patient_count||0),0);
  const prevAvg=prevPatients?prevSales/prevPatients:0;
  const prevMonthLabel=(()=>{const [y,m]=monthKey.split('-').map(Number);const d=new Date(y,m-2,1);return d.toLocaleDateString('en-IN',{month:'short',year:'numeric'});})();
  const deltaPct=(current,previous)=>previous>0?((current-previous)/previous)*100:null;
  const deltaMarkup=(current,previous,label,unit='%')=>{
    const d=deltaPct(current,previous);
    if(d===null)return `<span class="overview-kpi-delta neutral" title="Previous period has no recorded data">— No prior data</span>`;
    const up=d>=0,sign=up?'+':'';
    return `<span class="overview-kpi-delta ${up?'positive':'negative'}" title="${esc(label)}: ${money(previous)}">${up?'▲':'▼'} ${sign}${d.toFixed(1)}${unit}</span>`;
  };
  const todayPrevious=(overviewReports||[]).filter(r=>r.report_date===(()=>{const d=new Date(`${today}T12:00:00`);d.setDate(d.getDate()-1);return d.toISOString().slice(0,10);})()&&(staff?String(r.branch_id)===String(profile.branch_id):true)).reduce((a,r)=>a+Number(r.total_sales||0),0);
  const [monthYear,monthNumber]=monthKey.split('-').map(Number);
  const daysInMonth=new Date(monthYear,monthNumber,0).getDate();
  const elapsedDays=monthKey===today.slice(0,7)?Number(today.slice(8,10)):daysInMonth;
  const expectedPace=elapsedDays/daysInMonth*100;
  const paceGap=achievement-expectedPace;
  const kpis=[
    {label:"TODAY'S SALES",value:money(todaySales),meta:'Compared with yesterday',delta:deltaMarkup(todaySales,todayPrevious,'Yesterday'),tone:'blue',icon:'₹'},
    {label:'MONTH SALES',value:money(totalSales),meta:`vs ${prevMonthLabel} · same elapsed days`,delta:deltaMarkup(totalSales,prevSales,prevMonthLabel),tone:'red',icon:'↗'},
    {label:'PATIENTS SERVED',value:totalPatients.toLocaleString('en-IN'),meta:`vs ${prevMonthLabel} · same elapsed days`,delta:deltaMarkup(totalPatients,prevPatients,prevMonthLabel),tone:'teal',icon:'♙'},
    {label:'TARGET ACHIEVEMENT',value:fmtPct(achievement),meta:totalTarget?`${money(Math.max(totalTarget-totalSales,0))} balance`:'Monthly target not set',delta:`<span class="overview-kpi-delta ${paceGap>=0?'positive':'negative'}" title="Compared with expected month-to-date target pace">${paceGap>=0?'▲ Ahead':'▼ Behind'} ${Math.abs(paceGap).toFixed(1)} pp vs pace</span>`,tone:'gold',icon:'◎'},
    {label:'AVERAGE BILL',value:money(avgBill),meta:`vs ${prevMonthLabel} · same elapsed days`,delta:deltaMarkup(avgBill,prevAvg,prevMonthLabel),tone:'violet',icon:'⌁'}
  ];
  $('overviewKpis').innerHTML=kpis.map(k=>`<article class="overview-kpi ${k.tone}" tabindex="0" title="${esc(k.label)} · ${esc(k.meta)}"><span class="overview-kpi-icon">${k.icon}</span><span class="overview-kpi-label">${k.label}</span><strong>${k.value}</strong><small>${k.meta}</small>${k.delta}</article>`).join('');
  $('overviewNetworkGrid').innerHTML=staff?`<article class="overview-network-card own"><span class="overview-label">YOUR BRANCH</span><strong>${esc(branchLabel)}</strong><div class="overview-network-numbers"><b>${money(totalSales)}</b><span>${fmtPct(achievement)} achieved</span></div><div class="overview-progress"><i style="width:${Math.min(100,achievement)}%"></i></div><small>${money(totalTarget)} monthly target · ${totalPatients.toLocaleString('en-IN')} patients</small></article>`:nets.map(n=>`<article class="overview-network-card ${n.name.toLowerCase()}"><div class="overview-network-head"><span class="overview-label">${n.name} NETWORK</span><span>${n.count} branches</span></div><strong>${money(n.sales)}</strong><div class="overview-progress"><i style="width:${Math.min(100,n.target?n.sales/n.target*100:0)}%"></i></div><div class="overview-network-numbers"><span>${fmtPct(n.target?n.sales/n.target*100:0)} achieved</span><span>Target ${money(n.target)}</span></div><small>${n.patients.toLocaleString('en-IN')} patients</small></article>`).join('');
  const dates=[];const nowDate=new Date();const [yy,mm]=monthKey.split('-').map(Number);const lastDay=new Date(yy,mm,0).getDate();
  let count=overviewPeriod==='month'?lastDay:Number(overviewPeriod);let startDay=overviewPeriod==='month'?1:Math.max(1,nowDate.getDate()-count+1);if(monthKey!==today.slice(0,7)&&overviewPeriod!=='month')startDay=Math.max(1,lastDay-count+1);const endDay=overviewPeriod==='month'?lastDay:Math.min(lastDay,startDay+count-1);
  for(let d=startDay;d<=endDay;d++){const key=`${monthKey}-${String(d).padStart(2,'0')}`;dates.push({key,sales:source.filter(r=>r.report_date===key).filter(r=>!staff||String(r.branch_id)===String(profile.branch_id)).reduce((a,r)=>a+Number(r.total_sales||0),0)});}
  $('overviewChartTitle').textContent=overviewPeriod==='month'?'Daily sales · full month':`Daily sales · last ${overviewPeriod} days`;
  const chartRows=dates.map(d=>{const dayRows=source.filter(r=>r.report_date===d.key).filter(r=>!staff||String(r.branch_id)===String(profile.branch_id));const unomed=dayRows.filter(r=>[1,2,3,4,5].includes(Number(r.branch_id))).reduce((a,r)=>a+Number(r.total_sales||0),0);const neethi=dayRows.filter(r=>[6,7,8,9,10,11,12,13].includes(Number(r.branch_id))).reduce((a,r)=>a+Number(r.total_sales||0),0);const total=dayRows.reduce((a,r)=>a+Number(r.total_sales||0),0);return {...d,unomed,neethi,total};});
  renderOverviewSalesChart(chartRows,staff);
  const periodTotal=chartRows.reduce((a,x)=>a+x.total,0);$('overviewTrendFoot').textContent=`Period sales: ${money(periodTotal)} · ${chartRows.filter(x=>x.total>0).length} reporting days · Hover a point for exact sales`;
  show('overviewBranchPanel',!staff);
  const filtered=branchRows.filter(r=>overviewNetwork==='ALL'||String(r.network).toUpperCase()===overviewNetwork);
  const branchRowsToShow=overviewBranchesExpanded?filtered:filtered.slice(0,5);
  $('overviewBranchRows').innerHTML=branchRowsToShow.map((r,i)=>`<div class="overview-branch-row"><span class="overview-rank">${i+1}</span><div class="overview-branch-name"><strong>${esc(r.branch_name)}</strong><small>${esc(r.network)} · ${r.patients.toLocaleString('en-IN')} patients</small></div><div class="overview-branch-progress"><div><i style="width:${Math.min(100,r.achievement)}%"></i></div><small>${fmtPct(r.achievement)} of ${money(r.target)}</small></div><strong class="overview-branch-sales">${money(r.sales)}</strong></div>`).join('')||'<p>No branch results for this filter.</p>';
  const branchExpandButton=$('overviewDashboard').querySelector('[data-overview-branch-expand]');
  if(branchExpandButton){branchExpandButton.hidden=filtered.length<=5;branchExpandButton.textContent=overviewBranchesExpanded?'Show top 5 ↑':`View all ${filtered.length} branches ↓`;branchExpandButton.setAttribute('aria-expanded',String(overviewBranchesExpanded));}
  const branchFoot=$('overviewBranchFoot');
  if(branchFoot)branchFoot.textContent=filtered.length?(overviewBranchesExpanded?`Showing all ${filtered.length} branches`:`Showing top ${Math.min(5,filtered.length)} of ${filtered.length} branches`):'';
  const reportToday=(overviewReports||[]).filter(r=>r.report_date===today);const reported=new Set(reportToday.map(r=>String(r.branch_id)));const compliant=visibleBranches.filter(b=>reported.has(String(b.id))).length;
  $('overviewCompliance').innerHTML=`<div class="overview-compliance-count"><strong>${compliant}/${visibleBranches.length}</strong><span>branches submitted today</span></div><div class="overview-progress"><i style="width:${visibleBranches.length?compliant/visibleBranches.length*100:0}%"></i></div><small>${visibleBranches.length-compliant} branch(es) without a visible report today</small>`;
  const recent=(reports||[]).filter(r=>staff?String(r.branch_id)===String(profile.branch_id):true).slice(0,5);
  $('overviewRecent').innerHTML=recent.map(r=>{const b=branchMap.get(String(r.branch_id));return `<div class="overview-recent-row"><span><strong>${esc(b?.branch_name||'Branch')}</strong><small>${esc(r.report_date)}</small></span><b>${money(r.total_sales)}</b></div>`;}).join('')||'<p>No recent reports available.</p>';
}

async function loadTop5BranchLeaderboard() {
  const hosts = [
    { host: $('top5BranchRows'), note: $('top5BranchMsg'), period: $('top5PeriodLabel') },
    { host: $('staffTop5BranchRows'), note: $('staffTop5BranchMsg'), period: $('staffTop5PeriodLabel') }
  ].filter(item => item.host);
  if (!hosts.length || !db || !profile) return;

  const loading = '<p class="overview-empty top5-loading">Loading group leaderboard…</p>';
  hosts.forEach(item => {
    item.host.innerHTML = loading;
    if (item.period) item.period.textContent = `As of ${today}`;
  });

  const render = (rows) => {
    const ranked = rows
      .filter(row => Number(row.rank_no) >= 1 && Number(row.rank_no) <= 5)
      .sort((a, b) => Number(a.rank_no) - Number(b.rank_no));

    if (!ranked.length) {
      return '<p class="overview-empty">No monthly branch targets are configured for this month.</p>';
    }

    const makeCard = (row, index) => {
      const rank = Number(row.rank_no) || index + 1;
      const pct = Number(row.achievement_pct) || 0;
      const safePct = Math.min(100, Math.max(0, pct));
      const branch = esc(row.branch_name || 'Branch');
      const network = esc(row.network || '');
      const rankLabel = String(rank).padStart(2, '0');
      const tier = rank <= 3 ? `top5-podium-${rank}` : 'top5-list-card';
      return `<button type="button" class="top5-selectable ${tier}" data-top5-rank="${rank}" aria-pressed="false" aria-label="Rank ${rank}, ${branch}, ${network}, ${pct.toFixed(1)} percent achievement">
        <span class="top5-rank-mark" aria-hidden="true">${rank === 1 ? '♛' : rankLabel}</span>
        <span class="top5-branch-info"><strong>${branch}</strong><small>${network}</small>
          <span class="top5-progress-track" aria-hidden="true"><span class="top5-progress-fill" style="--top5-progress:${safePct}%"></span></span>
        </span>
        <strong class="top5-percent">${pct.toFixed(1)}<span>%</span></strong>
      </button>`;
    };

    const podium = ranked.filter(row => Number(row.rank_no) <= 3);
    const remaining = ranked.filter(row => Number(row.rank_no) > 3);
    return `<div class="top5-premium-layout">
      <div class="top5-podium-grid">${podium.map(makeCard).join('')}</div>
      ${remaining.length ? `<div class="top5-runners-up">${remaining.map(makeCard).join('')}</div>` : ''}
    </div>`;
  };

  const bindSelection = (host) => {
    if (host.dataset.top5Interactive === 'true') return;
    host.dataset.top5Interactive = 'true';
    host.addEventListener('click', event => {
      const card = event.target.closest('.top5-selectable');
      if (!card || !host.contains(card)) return;
      const wasSelected = card.getAttribute('aria-pressed') === 'true';
      host.querySelectorAll('.top5-selectable').forEach(item => {
        item.classList.remove('is-selected');
        item.setAttribute('aria-pressed', 'false');
      });
      if (!wasSelected) {
        card.classList.add('is-selected');
        card.setAttribute('aria-pressed', 'true');
      }
    });
  };

  try {
    const { data, error } = await db.rpc('get_top_group_branches', { p_as_of_date: today });
    if (error) throw error;
    const rows = Array.isArray(data) ? data : [];
    window.__top5BranchRows = rows;
    hosts.forEach(item => {
      item.host.innerHTML = render(rows);
      bindSelection(item.host);
      if (item.note) item.note.textContent = 'Select a branch to highlight its position. Showing rank, branch, network and achievement percentage only.';
    });

    const rankValueEl = $('branchRankValue');
    const rankGapEl = $('branchRankGap');
    const rankNextPositionEl = $('branchRankNextPosition');
    const rankNextBranchEl = $('branchRankNextBranch');
    const ownAchievementEl = $('branchRankOwnAchievement');
    const competitorAchievementEl = $('branchRankCompetitorAchievement');
    const rankDetailsToggle = $('branchRankDetailsToggle');
    const own = rows.find(row => row.is_current_branch === true);

    if (profile.role === 'branch_staff' && rankValueEl && rankGapEl) {
      if (!own) {
        rankValueEl.textContent = '—';
        rankGapEl.textContent = 'Rank unavailable for this month.';
        if (rankNextBranchEl) rankNextBranchEl.textContent = 'No ranking data';
        if (rankNextPositionEl) rankNextPositionEl.textContent = '—';
      } else {
        const ownRank = Number(own.rank_no) || 0;
        const nextRank = ownRank - 1;
        // The RPC may return the adjacent ranked row, or include its details
        // on the current-branch row. Use either source without exposing other
        // branch sales or target values.
        const nextBranch = rows.find(row => Number(row.rank_no) === nextRank)
          || (own.next_branch_name ? {
            branch_name: own.next_branch_name,
            network: own.next_branch_network,
            achievement_pct: own.next_branch_achievement_pct
          } : null);
        const ownPct = Number(own.achievement_pct);
        const competitorPct = nextBranch ? Number(nextBranch.achievement_pct) : NaN;
        const calculatedGap = Number.isFinite(competitorPct) && Number.isFinite(ownPct)
          ? Math.max(0, competitorPct - ownPct)
          : Number(own.gap_to_next_pct || 0);

        rankValueEl.textContent = ownRank ? `#${ownRank}` : '—';
        if (rankNextPositionEl) rankNextPositionEl.textContent = ownRank > 1 ? `#${nextRank}` : 'LEADER';
        if (rankNextBranchEl) {
          rankNextBranchEl.textContent = ownRank === 1
            ? 'You are the group leader'
            : (nextBranch?.branch_name || 'Branch name unavailable');
          rankNextBranchEl.title = nextBranch?.network ? `${nextBranch.network} branch` : '';
        }
        rankGapEl.textContent = ownRank === 1
          ? 'You are currently #1 in the group.'
          : `Need +${calculatedGap.toFixed(1)} percentage points to overtake #${nextRank}.`;
        if (ownAchievementEl) ownAchievementEl.textContent =
          `Your achievement: ${Number.isFinite(ownPct) ? ownPct.toFixed(1) + '%' : '—'}`;
        if (competitorAchievementEl) competitorAchievementEl.textContent =
          `#${nextRank} achievement: ${Number.isFinite(competitorPct) ? competitorPct.toFixed(1) + '%' : 'Not supplied'}`;
      }
    }

    if (rankDetailsToggle && rankDetailsToggle.dataset.bound !== 'true') {
      rankDetailsToggle.dataset.bound = 'true';
      rankDetailsToggle.addEventListener('click', () => {
        const panel = $('branchRankDetails');
        if (!panel) return;
        const opening = panel.hidden;
        panel.hidden = !opening;
        rankDetailsToggle.setAttribute('aria-expanded', String(opening));
        rankDetailsToggle.textContent = opening ? 'Less' : 'Details';
      });
    }
  } catch (err) {
    window.__top5BranchRows = [];
    hosts.forEach(item => {
      item.host.innerHTML = '<p class="overview-empty">Leaderboard unavailable. Check the database setup.</p>';
      if (item.note) item.note.textContent = `Top 5 query failed: ${err.message || 'Unknown Supabase error'}.`;
    });
    const rankValueEl = $('branchRankValue');
    const rankGapEl = $('branchRankGap');
    const rankNextBranchEl = $('branchRankNextBranch');
    if (profile?.role === 'branch_staff') {
      if (rankValueEl) rankValueEl.textContent = 'Unavailable';
      if (rankNextBranchEl) rankNextBranchEl.textContent = 'Ranking unavailable';
      if (rankGapEl) rankGapEl.textContent = `Ranking query failed: ${err.message || 'Check Supabase SQL setup.'}`;
    }
    console.error('Top 5 branch leaderboard unavailable:', err);
  }
}
async function loadStaffMonthComparison() {
  const host=$('staffMonthComparisonCards'), note=$('staffMonthComparisonMsg');
  const periodEl=$('staffMonthComparisonPeriod');
  if(!host || !db || profile?.role!=='branch_staff' || !profile.branch_id) return;

  const [year,month,day]=today.split('-').map(Number);
  const currentStart=`${year}-${String(month).padStart(2,'0')}-01`;
  const prevMonthDate=new Date(year,month-2,1);
  const prevStart=`${prevMonthDate.getFullYear()}-${String(prevMonthDate.getMonth()+1).padStart(2,'0')}-01`;
  const prevLast=new Date(prevMonthDate.getFullYear(),prevMonthDate.getMonth()+1,0).getDate();
  const compareDay=Math.min(day,prevLast);
  const currentEnd=today;
  const prevEnd=`${prevStart.slice(0,7)}-${String(compareDay).padStart(2,'0')}`;
  const monthLabel=(dateString)=>new Date(Number(dateString.slice(0,4)),Number(dateString.slice(5,7))-1,1)
    .toLocaleDateString('en-IN',{month:'long',year:'numeric'});
  const shortDate=(dateString)=>`${Number(dateString.slice(8,10))} ${new Date(Number(dateString.slice(0,4)),Number(dateString.slice(5,7))-1,1).toLocaleDateString('en-IN',{month:'short'})}`;
  const currentMonthName=monthLabel(currentStart), previousMonthName=monthLabel(prevStart);

  host.innerHTML='<p class="chart-loading">Loading your branch performance…</p>';
  if(periodEl) periodEl.textContent=`${currentMonthName} · ${shortDate(currentStart)}–${shortDate(currentEnd)}  vs  ${previousMonthName} · ${shortDate(prevStart)}–${shortDate(prevEnd)}`;

  try {
    const fetchPeriod=async(start,end)=>{
      const {data,error}=await db.from('daily_reports').select('report_date,total_sales,patient_count')
        .eq('branch_id',profile.branch_id).gte('report_date',start).lte('report_date',end);
      if(error) throw error;
      return data||[];
    };
    const [current,previous]=await Promise.all([
      fetchPeriod(currentStart,currentEnd),
      fetchPeriod(prevStart,prevEnd)
    ]);
    const sum=rows=>rows.reduce((a,r)=>({
      sales:a.sales+Number(r.total_sales||0),
      patients:a.patients+Number(r.patient_count||0),
      days:a.days+1
    }),{sales:0,patients:0,days:0});
    const c=sum(current),p=sum(previous);
    const currentAvg=c.patients?c.sales/c.patients:0;
    const previousAvg=p.patients?p.sales/p.patients:0;
    const change=(now,before)=>before>0?((now-before)/before)*100:null;
    const metrics=[
      {key:'sales',label:'Sales',icon:'₹',current:money(c.sales),previous:money(p.sales),raw:c.sales,prior:p.sales,delta:change(c.sales,p.sales),difference:Math.abs(c.sales-p.sales),formatDiff:v=>money(v),insight:(delta,diff)=>delta===null?'No previous-period sales available for comparison.':delta<0?`Sales decreased by ${money(diff)} compared with ${previousMonthName}.`:`Sales increased by ${money(diff)} compared with ${previousMonthName}.`,action:'Review daily sales momentum, pending follow-ups and package conversions.'},
      {key:'patients',label:'Patients',icon:'♙',current:c.patients.toLocaleString('en-IN'),previous:p.patients.toLocaleString('en-IN'),raw:c.patients,prior:p.patients,delta:change(c.patients,p.patients),difference:Math.abs(c.patients-p.patients),formatDiff:v=>`${v.toLocaleString('en-IN')} patients`,insight:(delta,diff)=>delta===null?'No previous-period patient count available for comparison.':delta<0?`${diff.toLocaleString('en-IN')} fewer patients than ${previousMonthName}.`:`${diff.toLocaleString('en-IN')} more patients than ${previousMonthName}.`,action:'Focus on patient retention, doctor referrals and follow-up conversion.'},
      {key:'average',label:'Average bill',icon:'↗',current:money(currentAvg),previous:money(previousAvg),raw:currentAvg,prior:previousAvg,delta:change(currentAvg,previousAvg),difference:Math.abs(currentAvg-previousAvg),formatDiff:v=>money(v),insight:(delta,diff)=>delta===null?'No previous-period average bill available for comparison.':delta<0?`Average bill decreased by ${money(diff)} per patient.`:`Average bill increased by ${money(diff)} per patient.`,action:'Review package mix and suitable test-profile recommendations.'}
    ];
    const fmtDelta=v=>v===null?'—':`${v>=0?'↑':'↓'} ${Math.abs(v).toFixed(1)}%`;
    const safePct=v=>v===null?0:Math.max(0,Math.min(100,v));
    const renderCards=selectedKey=>{
      host.innerHTML=`
        <div class="staff-m2m-month-strip">
          <span class="staff-m2m-period-chip is-current"><i></i> ${esc(currentMonthName)}</span>
          <span class="staff-m2m-vs">VS</span>
          <span class="staff-m2m-period-chip"><i></i> ${esc(previousMonthName)}</span>
          <span class="staff-m2m-same-period">Same elapsed days</span>
        </div>
        <div class="staff-m2m-grid">
          ${metrics.map(m=>`
            <button type="button" class="staff-m2m-card ${m.key===selectedKey?'is-selected':''} ${m.delta!==null&&m.delta<0?'is-negative':'is-positive'}" data-m2m-key="${m.key}" aria-pressed="${m.key===selectedKey?'true':'false'}">
              <span class="staff-m2m-card-top"><span class="staff-m2m-icon">${m.icon}</span><span class="staff-m2m-label">${m.label}</span><span class="staff-m2m-delta ${m.delta!==null&&m.delta<0?'is-down':'is-up'}">${fmtDelta(m.delta)}</span></span>
              <strong class="staff-m2m-current">${m.current}</strong>
              <span class="staff-m2m-previous">${esc(previousMonthName)}: ${m.previous}</span>
              <span class="staff-m2m-track"><i style="width:${m.prior>0?safePct((m.raw/m.prior)*100):0}%"></i></span>
            </button>`).join('')}
        </div>
        <div class="staff-m2m-insight" aria-live="polite">
          <div class="staff-m2m-insight-copy"><span class="staff-m2m-insight-kicker">SELECTED METRIC · ${esc(selectedKey.toUpperCase())}</span><strong>${metrics.find(m=>m.key===selectedKey).insight(metrics.find(m=>m.key===selectedKey).delta,metrics.find(m=>m.key===selectedKey).difference)}</strong><small>${metrics.find(m=>m.key===selectedKey).action}</small></div>
          <span class="staff-m2m-insight-mark">${metrics.find(m=>m.key===selectedKey).delta!==null&&metrics.find(m=>m.key===selectedKey).delta<0?'!':'✓'}</span>
        </div>`;
    };
    renderCards('sales');
    host.onclick=(event)=>{
      const button=event.target.closest('[data-m2m-key]');
      if(!button || !host.contains(button)) return;
      renderCards(button.dataset.m2mKey);
    };
    if(note) note.textContent=`Your assigned branch only · ${shortDate(currentStart)}–${shortDate(currentEnd)} compared with ${shortDate(prevStart)}–${shortDate(prevEnd)}. Select a metric to view its performance insight.`;
  } catch(err) {
    host.innerHTML='<p class="overview-empty">Could not load the monthly comparison.</p>';
    if(note) note.textContent=`${err.message||'Monthly comparison query failed.'} Check daily_reports read access for your assigned branch.`;
  }
}

function renderDailyTrend(monthReports) {
  const monthKey = $('performanceMonth')?.value || today.slice(0,7);
  const byDate = new Map();

  monthReports.forEach(r => {
    const d = r.report_date;
    if (!d) return;

    // Ignore future-dated reports in the current month's graph.
    if (monthKey === today.slice(0,7) && d > today) return;

    byDate.set(d, (byDate.get(d) || 0) + Number(r.total_sales || 0));
  });

  const dates = [...byDate.keys()].sort();

  if (!dates.length) {
    $('dailyTrend').innerHTML =
      '<p>No sales reports available for this month yet.</p>';
    return;
  }

  const max = Math.max(...dates.map(d => byDate.get(d)), 1);

  $('dailyTrend').innerHTML = dates.map(d => {
    const v = byDate.get(d);
    const height = Math.max(2, v / max * 100);

    return `
      <div class="trend-day" title="${esc(d)} · ${money(v)}">
        <strong style="font-size:11px;color:#142b49;white-space:nowrap;margin-bottom:5px;">
          ${money(v)}
        </strong>
        <div class="trend-bar-wrap">
          <span class="trend-bar" style="height:${height}%"></span>
        </div>
        <small>${esc(d.slice(8))}</small>
      </div>
    `;
  }).join('');
}
function generateManagementReport() {
  const box=$('managementReportText');
  const data=window.__managementReportData;
  if(!data) { $('managementReportMsg').textContent='Target data is not ready yet. Press Refresh data and try again.'; return; }
  const dateLabel=new Date(today+'T12:00:00').toLocaleDateString('en-IN',{day:'2-digit',month:'short',year:'numeric'});
  const rows=data.rows||[];
  const networkSummary=(network)=>{const arr=rows.filter(r=>r.network===network);const target=arr.reduce((s,r)=>s+r.target,0);const sales=arr.reduce((s,r)=>s+r.sales,0);const balance=Math.max(target-sales,0);return {target,sales,balance,pct:target?sales/target*100:0,arr};};
  const un=networkSummary('UNOMED'),ne=networkSummary('NEETHI');
  const groupTarget=un.target+ne.target,groupSales=un.sales+ne.sales,groupBalance=Math.max(groupTarget-groupSales,0);
  const dailyToday=reports.filter(r=>r.report_date===today).reduce((s,r)=>s+Number(r.total_sales||0),0);
  const prevDate=new Date(new Date(today+'T12:00:00').getTime()-86400000).toISOString().slice(0,10);
  const dailyPrev=reports.filter(r=>r.report_date===prevDate).reduce((s,r)=>s+Number(r.total_sales||0),0);
  const pct = n => n.toFixed(1) + '%';
  const lines = ['📊 UNOMED + NEETHI — MANAGEMENT REPORT', '📅 As on ' + dateLabel, '', '📈 GROUP PERFORMANCE', 'Sales: ' + money(groupSales) + ' / ' + money(groupTarget)];
  const critical=rows.filter(r=>r.alertClass==='alert-red'); const missing=rows.filter(r=>r.missing);
  lines.push('', '🚦 MANAGEMENT FOLLOW-UP');
  if(critical.length) lines.push('Critical pace: '+critical.map(r=>r.branch_name).join(', ')+'.'); else lines.push('No branches currently flagged critical by the calendar-day pace rule.');
  if(missing.length) lines.push('Missing monthly target: '+missing.map(r=>r.branch_name).join(', ')+'.');
  lines.push('', 'Note: pace alerts compare MTD sales with expected calendar-day progress. Confirm records before official circulation.');
  box.value=lines.join('\n'); $('managementReportMsg').textContent='Report generated. Review the figures, then copy or download it.'; $('managementReportMsg').style.color='#16764a';
}
async function copyManagementReport() {
  const textValue=$('managementReportText').value;
  if(!textValue.trim()) { $('managementReportMsg').textContent='Generate the report first.'; return; }
  try { await navigator.clipboard.writeText(textValue); $('managementReportMsg').textContent='Copied. You can paste it into your management WhatsApp group.'; $('managementReportMsg').style.color='#16764a'; }
  catch { $('managementReportText').focus(); $('managementReportText').select(); $('managementReportMsg').textContent='Clipboard access was blocked. The report is selected; press Ctrl+C to copy.'; }
}
function downloadManagementReport() {
  const textValue=$('managementReportText').value;
  if(!textValue.trim()) { $('managementReportMsg').textContent='Generate the report first.'; return; }
  const blob = new Blob([textValue + '\n'], { type: 'text/plain;charset=utf-8' }); const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = 'unomed-neethi-management-report.txt'; document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
}

function openSalesConfirmation(e) {
  e?.preventDefault?.();
  const form = $('salesForm');
  const modal = $('salesConfirmModal');
  const content = $('salesConfirmContent');
  if (!form || !modal || !content) {
    msg('salesMsg', 'Review window could not be loaded. Please refresh the page.');
    return;
  }
  if (!form.reportValidity()) {
    const invalid = form.querySelector(':invalid');
    if (invalid) {
      invalid.focus();
      msg('salesMsg', `${invalid.labels?.[0]?.textContent || invalid.id || 'A required field'} needs a valid value.`);
    } else {
      msg('salesMsg', 'Please complete the required sales entry fields before reviewing.');
    }
    return;
  }

  const branch = branches.find(b => String(b.id) === String(profile?.branch_id));
  const selected = names.map((name, i) => ({
    name,
    qty: Number($('p' + i)?.value || 0)
  })).filter(x => x.qty > 0);
  const rows = selected.length
    ? selected.map(x => `<div class="confirm-package-row"><span>${esc(x.name)}</span><strong>${x.qty}</strong></div>`).join('')
    : '<p class="confirm-no-packages">No package sales entered</p>';

  content.innerHTML = `<div class="confirm-summary-grid">
    <div><span>Branch</span><strong>${esc(branch?.branch_name || 'Assigned branch')}</strong></div>
    <div><span>Report date</span><strong>${esc($('date')?.value || '')}</strong></div>
    <div><span>Total sales</span><strong>${money($('sales')?.value || 0)}</strong></div>
    <div><span>Patients</span><strong>${Number($('patients')?.value || 0)}</strong></div>
    <div><span>Home collections</span><strong>${Number($('home')?.value || 0)}</strong></div>
    <div><span>Google reviews</span><strong>${Number($('reviews')?.value || 0)}</strong></div>
  </div><div class="confirm-package-list">
    <div class="confirm-package-heading"><strong>Package counts</strong><span>${selected.length} selected</span></div>${rows}
  </div>`;

  modal.classList.remove('hidden');
  modal.setAttribute('aria-hidden', 'false');
  document.body.classList.add('sales-confirm-open');
  $('confirmSalesSubmit')?.focus();
}
function closeSalesConfirmation() { const modal=$('salesConfirmModal'); if(modal){ modal.classList.add('hidden'); modal.setAttribute('aria-hidden','true'); } document.body.classList.remove('sales-confirm-open'); }
async function submitConfirmedSales() {
  const btn=$('confirmSalesSubmit');
  if(!btn || btn.disabled) return;
  btn.disabled=true; btn.textContent='Submitting…';
  try {
    const saved = await submit({preventDefault(){}});
    if(saved === true) closeSalesConfirmation();
  } catch(err) {
    msg('salesMsg', err?.message || 'Submission failed. Please try again.');
  } finally {
    btn.disabled=false; btn.textContent='Confirm & submit';
  }
}

async function submit(e) {
  e.preventDefault();
  if(!editingReportId && profile?.role!=='branch_staff') { msg('salesMsg','Only branch staff can submit new reports.'); return false; }
  const branch=branches.find(b=>String(b.id)===String(profile.branch_id));
  if(!editingReportId && !branch) { msg('salesMsg','No valid active branch assigned.'); return false; }
  const btn=$('reviewSalesSubmit') || $('salesForm')?.querySelector('button[type="submit"],button:not([type])');
  if(btn) btn.disabled=true; msg('salesMsg',editingReportId?'Saving corrections…':'Submitting…');
  try {
    const packages=names.map((name,i)=>({package_name:name,quantity:Number($('p'+i).value||0)})).filter(x=>x.quantity>0);
    if(editingReportId) {
      const {error}=await db.rpc('correct_daily_report',{p_report_id:String(editingReportId),p_report_date:$('date').value,p_total_sales:Number($('sales').value),p_patient_count:Number($('patients').value),p_home_collections:Number($('home').value||0),p_google_reviews:Number($('reviews').value||0),p_packages:packages});
      if(error) throw error;
      msg('salesMsg','Report corrections saved successfully. The original report was updated.',true);
      cancelReportCorrection(false);
      await loadReports(); await loadCorrectionReports();
      return true;
    } else {
      const {data:r,error}=await db.from('daily_reports').insert({branch_id:branch.id,report_date:$('date').value,total_sales:Number($('sales').value),patient_count:Number($('patients').value),home_collections:Number($('home').value||0),google_reviews:Number($('reviews').value||0),submitted_by:user.id,status:'submitted'}).select('id').single();
      if(error) throw error;
      const rows=packages.map(x=>({...x,report_id:r.id}));
      if(rows.length) { const {error:pe}=await db.from('package_sales').insert(rows); if(pe) throw new Error('Report saved but package counts failed. Check the database before retrying: '+pe.message); }
      msg('salesMsg','Report submitted.',true); $('salesForm').reset(); $('date').value=today; names.forEach((_,i)=>$('p'+i).value=0); renderSelectedPackages(); await loadReports(); await loadCorrectionReports();
      return true;
    }
  } catch(err) { msg('salesMsg',err.message||'Submission failed'); return false; }
  finally { if(btn) btn.disabled=false; }
}

async function loadCorrectionReports() {
  if(!db || !profile) return;
  const body=$('correctionRows');
  body.innerHTML='<tr><td colspan="5">Loading reports…</td></tr>';
  let query=db.from('daily_reports').select('id,branch_id,report_date,total_sales,patient_count,home_collections,google_reviews,status').order('report_date',{ascending:false}).limit(200);
  const date=$('correctionDate').value, branchId=$('correctionBranch').value;
  if(date) query=query.eq('report_date',date);
  if(profile.role==='branch_staff') query=query.eq('branch_id',profile.branch_id);
  else if(branchId) query=query.eq('branch_id',branchId);
  const {data,error}=await query;
  if(error) { body.innerHTML=`<tr><td colspan="5">${esc(error.message)}</td></tr>`; $('correctionMsg').textContent='Could not load reports. Check report read permissions.'; return; }
  const list=data||[], branchMap=new Map(branches.map(b=>[String(b.id),b]));
  if(!list.length) { body.innerHTML='<tr><td colspan="5">No submitted reports found for this filter.</td></tr>'; $('correctionMsg').textContent=''; return; }
  body.innerHTML=list.map(r=>{const b=branchMap.get(String(r.branch_id))||{};return `<tr><td>${esc(r.report_date)}</td><td>${esc(b.branch_name||'Branch')}</td><td>${money(r.total_sales)}</td><td>${Number(r.patient_count||0).toLocaleString('en-IN')}</td><td><button type="button" class="secondary" data-correction-edit="${esc(r.id)}">Edit</button> <button type="button" class="secondary" data-correction-history="${esc(r.id)}">History</button></td></tr>`;}).join('');
  $('correctionMsg').textContent=`Showing ${list.length} recent permitted report(s), maximum 200.`;
}

async function beginEditReport(id) {
  $('correctionMsg').textContent='Loading report details…';
  const {data:r,error}=await db.from('daily_reports').select('id,branch_id,report_date,total_sales,patient_count,home_collections,google_reviews').eq('id',id).maybeSingle();
  if(error || !r) { $('correctionMsg').textContent=error?.message||'Report not found or access denied.'; return; }
  const {data:ps,error:pe}=await db.from('package_sales').select('package_name,quantity').eq('report_id',r.id);
  if(pe) { $('correctionMsg').textContent='Could not load package counts: '+pe.message; return; }
  editingReportId=r.id;
  $('date').value=r.report_date||today; $('sales').value=Number(r.total_sales||0); $('patients').value=Number(r.patient_count||0); $('home').value=Number(r.home_collections||0); $('reviews').value=Number(r.google_reviews||0);
  names.forEach((name,i)=>{const row=(ps||[]).find(x=>x.package_name===name);$('p'+i).value=Number(row?.quantity||0);});
  renderSelectedPackages(); $('cancelCorrection').classList.remove('hidden');
  const submitBtn=$('reviewSalesSubmit'); if(submitBtn) submitBtn.textContent='Review corrections';
  $('correctionMsg').textContent=`Editing report ${r.report_date}. Update the fields in Daily Sales Entry and save.`;
  $('salesMsg').textContent='Correction mode: changes will update this existing report.';
  $('entry').classList.remove('hidden'); $('entry').scrollIntoView({behavior:'smooth',block:'start'});
}

function cancelReportCorrection(clearMessage=true) {
  editingReportId=null;
  $('cancelCorrection').classList.add('hidden');
  $('salesForm').reset(); $('date').value=today; names.forEach((_,i)=>$('p'+i).value=0); renderSelectedPackages();
  const submitBtn=$('reviewSalesSubmit'); if(submitBtn) submitBtn.textContent='Review & submit report →';
  if(clearMessage) $('salesMsg').textContent='Correction cancelled.';
}

async function viewReportHistory(id) {
  const panel=$('correctionHistory'), target=$('correctionHistoryRows');
  panel.classList.remove('hidden'); target.textContent='Loading history…';
  panel.scrollIntoView({behavior:'smooth',block:'nearest'});
  const {data,error}=await db.rpc('get_daily_report_history',{p_report_id:String(id)});
  if(error) { target.textContent='History unavailable: '+error.message; return; }
  if(!data?.length) { target.textContent='No corrections have been recorded for this report.'; return; }
  const branchMap=new Map(branches.map(b=>[String(b.id),b.branch_name]));
  target.innerHTML=data.map(x=>{
    const branchName=branchMap.get(String(x.branch_id))||'Branch';
    const changedBy=x.changed_by_name||'Unknown staff member';
    const before=x.old_values||{}, after=x.new_values||{};
    const fields=[['Report date','report_date'],['Sales','total_sales'],['Patients','patient_count'],['Home collections','home_collections'],['Google reviews','google_reviews']];
    const changes=fields.filter(([,key])=>String(before[key]??'')!==String(after[key]??''));
    const changesHtml=changes.length?`<div style="margin:8px 0"><strong>Changed fields</strong><ul>${changes.map(([label,key])=>`<li>${esc(label)}: ${esc(String(before[key]??'—'))} → ${esc(String(after[key]??'—'))}</li>`).join('')}</ul></div>`:'<p>No main report fields changed (package counts may have changed).</p>';
    return `<article style="padding:14px 0;border-top:1px solid #e3e9f1"><strong>${esc(new Date(x.changed_at).toLocaleString('en-IN'))}</strong><p style="margin:6px 0;color:#526b88">Changed by: <strong>${esc(changedBy)}</strong></p><p style="margin:4px 0;color:#526b88">Branch: <strong>${esc(branchName)}</strong></p>${changesHtml}<details><summary>View complete before and after values</summary><p><strong>Before</strong></p><pre style="white-space:pre-wrap;overflow-wrap:anywhere">${esc(JSON.stringify(before,null,2))}</pre><p><strong>After</strong></p><pre style="white-space:pre-wrap;overflow-wrap:anywhere">${esc(JSON.stringify(after,null,2))}</pre></details></article>`;
  }).join('');
}


// Employee task assignment workflow. RLS policies in employee_tasks_scope.sql are authoritative.
let employeeTaskRecords=[];
async function loadEmployeeTasks(){
  const body=$('employeeTaskRows'); if(!body||!db||!profile)return;
  try{
    const {data,error}=await db.from('employee_tasks').select('id,employee_id,branch_id,title,description,due_date,priority,status,created_at').order('due_date',{ascending:true}).limit(500);
    if(error)throw error;
    employeeTaskRecords=data||[];
    const names=new Map(employeeRecords.map(e=>[String(e.id),e.full_name]));
    const todayLocal=today;
    const open=employeeTaskRecords.filter(t=>t.status!=='completed');
    const overdue=open.filter(t=>t.due_date<todayLocal).length;
    const dueToday=open.filter(t=>t.due_date===todayLocal).length;
    $('employeeTaskSummary').innerHTML=`<article class="stat"><span>Open tasks</span><strong>${open.length}</strong></article><article class="stat"><span>Overdue</span><strong>${overdue}</strong></article><article class="stat"><span>Due today</span><strong>${dueToday}</strong></article><article class="stat"><span>Completed</span><strong>${employeeTaskRecords.filter(t=>t.status==='completed').length}</strong></article>`;
    const filter=$('taskStatusFilter').value;
    const rows=employeeTaskRecords.filter(t=>filter==='all'||(filter==='open'?t.status!=='completed':t.status===filter));
    $('employeeTaskRows').innerHTML=rows.map(t=>{
      const overdueFlag=t.status!=='completed'&&t.due_date<todayLocal;
      const canUpdate=String(employeeRecords.find(e=>String(e.id)===String(t.employee_id))?.auth_user_id||'')===String(user.id)||canManageEmployees();
      const options=['pending','in_progress','completed'].map(v=>`<option value="${v}" ${t.status===v?'selected':''}>${v.replace('_',' ')}</option>`).join('');
      return `<tr><td><strong>${esc(t.title)}</strong>${t.description?`<br><small>${esc(t.description)}</small>`:''}</td><td>${esc(names.get(String(t.employee_id))||'Employee')}</td><td>${esc(t.due_date)}${overdueFlag?' <span class="pill" style="background:#fee2e2;color:#991b1b">Overdue</span>':''}</td><td>${esc(t.priority)}</td><td>${esc(t.status.replace('_',' '))}</td><td>${canUpdate?`<select data-task-status="${t.id}" aria-label="Update task status">${options}</select><button type="button" class="secondary" data-task-save="${t.id}">Update</button>`:'—'}</td></tr>`;
    }).join('')||'<tr><td colspan="6">No tasks match this filter.</td></tr>';
    // Only deadlines relevant to the signed-in user are surfaced for staff; managers see permitted tasks.
    employeeTaskAlerts=employeeTaskRecords.filter(t=>t.status!=='completed'&&(t.due_date<todayLocal||t.due_date===todayLocal)).map(t=>({...t,employee_name:names.get(String(t.employee_id))||'Employee'}));
    if(String(profile.role).toLowerCase()==='branch_staff') employeeTaskAlerts=employeeTaskAlerts.filter(t=>String(employeeRecords.find(e=>String(e.id)===String(t.employee_id))?.auth_user_id||'')===String(user.id));
    else employeeTaskAlerts=employeeTaskAlerts.filter(t=>t.due_date<=todayLocal);
    renderPortalNotifications();
  }catch(err){$('employeeTaskRows').innerHTML=`<tr><td colspan="6">Task workflow setup required: ${esc(err.message||err)}. Run employee_tasks_scope.sql in Supabase, then refresh.</td></tr>`;employeeMessage('employeeTaskMsg','Task database setup required. Run employee_tasks_scope.sql in Supabase.');}
}
async function createEmployeeTask(e){
  e.preventDefault(); if(!canManageEmployees()){employeeMessage('employeeTaskMsg','Only management or branch managers can assign tasks.');return;}
  const emp=employeeRecords.find(x=>String(x.id)===$('taskEmployee').value);if(!emp){employeeMessage('employeeTaskMsg','Select an active employee.');return;}
  const payload={employee_id:emp.id,branch_id:emp.branch_id,title:$('taskTitle').value.trim(),description:$('taskDescription').value.trim()||null,due_date:$('taskDueDate').value,priority:$('taskPriority').value,status:'pending',created_by:user.id};
  try{const {error}=await db.from('employee_tasks').insert(payload);if(error)throw error;$('employeeTaskForm').reset();$('taskDueDate').value=today;employeeMessage('employeeTaskMsg','Task assigned successfully.',true);await loadEmployeeTasks();}
  catch(err){employeeMessage('employeeTaskMsg',err.message||'Could not assign task. Check task-table RLS policies.');}
}
async function handleEmployeeTaskAction(e){
  const btn=e.target.closest('[data-task-save]');if(!btn)return;
  const id=btn.dataset.taskSave;const status=$(`task-status-${id}`)?.value||document.querySelector(`[data-task-status="${CSS.escape(id)}"]`)?.value;
  if(!status)return;
  const payload={status,completed_at:status==='completed'?new Date().toISOString():null,updated_at:new Date().toISOString()};
  try{const {error}=await db.from('employee_tasks').update(payload).eq('id',id);if(error)throw error;employeeMessage('employeeTaskMsg','Task status updated.',true);await loadEmployeeTasks();}
  catch(err){employeeMessage('employeeTaskMsg',err.message||'Could not update task.');}
}

// Employee performance module. Database security is enforced by the SQL RLS policies,
// not by these UI visibility checks alone.
let employeeRecords = [];
let employeeEditingId = null;
function canManageEmployees() { return ['admin','management','branch_manager'].includes(String(profile?.role||'').toLowerCase()); }
function employeeMessage(id,text,ok=false) { const el=$(id); if(el){el.textContent=text;el.style.color=ok?'#16764a':'#a21d37';} }
async function loadEmployeeModule() {
  if(!profile || !db) return;
  show('employeeSection', true);
  // The first sidebar visibility pass runs before employee data loads. Refresh
  // it now that the employee section has been made visible, otherwise the
  // Employee module link remains marked nav-hidden for Admin/Management.
  refreshSidebarVisibility();
  show('employeeAdminPanel', ['admin','management'].includes(String(profile?.role||'').toLowerCase()));
  show('employeeTargetPanel', canManageEmployees());
  $('employeeBranch').innerHTML = branches.map(b => '<option value="' + b.id + '">' + esc(b.branch_name) + '</option>').join('');
  try {
    let query=db.from('employee_directory').select('id,employee_code,full_name,branch_id,designation,department,mobile,login_email,active,auth_user_id').order('full_name');
    // Branch staff are scoped by RLS; management/branch managers can see their authorized records.
    const {data,error}=await query;
    if(error) throw error;
    employeeRecords=data||[];
    const branchMap=new Map(branches.map(b=>[String(b.id),b]));
    $('employeeRows').innerHTML=employeeRecords.map(e=>`<tr><td>${esc(e.full_name)}</td><td>${esc(e.employee_code||'—')}</td><td>${esc(branchMap.get(String(e.branch_id))?.branch_name||'—')}</td><td>${esc(e.designation||'—')}</td><td><span class="pill">${e.active?'Active':'Inactive'}</span></td><td>${e.auth_user_id?'Login active':'No login'}</td><td>${['admin','management'].includes(String(profile?.role||'').toLowerCase())?`<button type="button" class="secondary" data-employee-action="edit" data-id="${e.id}">Edit</button> <button type="button" class="secondary" data-employee-action="login" data-id="${e.id}">${e.auth_user_id?'Reset login':'Create login'}</button>`:'—'}</td></tr>`).join('')||'<tr><td colspan="7">No employees yet. Management can add employees above.</td></tr>';
    $('activityEmployee').innerHTML=employeeRecords.filter(e=>e.active).map(e=>`<option value="${e.id}">${esc(e.full_name)} — ${esc(branchMap.get(String(e.branch_id))?.branch_name||'Branch')}</option>`).join('');
    $('targetEmployee').innerHTML=employeeRecords.filter(e=>e.active).map(e=>`<option value="${e.id}">${esc(e.full_name)} — ${esc(branchMap.get(String(e.branch_id))?.branch_name||'Branch')} (${esc(e.designation||'')})</option>`).join('');
    $('taskEmployee').innerHTML=employeeRecords.filter(e=>e.active).map(e=>`<option value="${e.id}">${esc(e.full_name)} — ${esc(branchMap.get(String(e.branch_id))?.branch_name||'Branch')}</option>`).join('');
    show('employeeTaskAdminPanel',canManageEmployees());
    $('taskDueDate').value=today;
    await loadEmployeeTargets();
    await loadCollectionBranchAllocation();
    const active=employeeRecords.filter(e=>e.active).length;
    $('employeeSummary').innerHTML=`<article class="stat"><span>Employees visible</span><strong>${employeeRecords.length}</strong></article><article class="stat"><span>Active employees</span><strong>${active}</strong></article><article class="stat"><span>Branches represented</span><strong>${new Set(employeeRecords.map(e=>e.branch_id)).size}</strong></article>`;
    await loadEmployeeActivities();
    await loadEmployeeTasks();
  } catch(err) {
    $('employeeRows').innerHTML=`<tr><td colspan="5">Employee module not ready: ${esc(err.message||err)}</td></tr>`;
    $('activityRows').innerHTML='<tr><td colspan="9">Run employee_module_schema.sql in Supabase SQL Editor, then refresh.</td></tr>';
    employeeMessage('employeeMsg','Database setup required. Run employee_module_schema.sql in Supabase, then refresh.');
  }
}

// ---------------- Collection staff route allocation ----------------
const COLLECTION_PROCESSING_CENTRE_IDS=[1,2,3];
function collectionAllocationMessage(text, ok=false){const el=$('collectionAllocationMessage');if(el){el.textContent=text;el.style.color=ok?'#16764a':'#a21d37';}}
function collectionRouteCentres(){return COLLECTION_PROCESSING_CENTRE_IDS.map(id=>({id,name:branches.find(b=>Number(b.id)===id)?.branch_name||({1:'UNOMED Kannur',2:'UNOMED Payyanur',3:'UNOMED Cherupuzha'}[id])}));}
function renderCollectionRouteMatrix(selectedRoutes=[]){
 const host=$('collectionAllocationBranches');if(!host)return;
 const selected=new Set((selectedRoutes||[]).map(x=>`${Number(x.sender_branch_id)}:${Number(x.processing_centre_id)}`));
 const senders=(branches||[]).filter(b=>b.active!==false);
 const centres=collectionRouteCentres();
 host.innerHTML=`<div class="collection-route-head"><span>Sending branch</span>${centres.map(c=>`<span>${esc(c.name)}</span>`).join('')}</div>`+senders.map(b=>`<div class="collection-route-row"><strong>${esc(b.branch_name)}<small>${esc(b.network||'')}</small></strong>${centres.map(c=>{const key=`${Number(b.id)}:${c.id}`;return `<label class="collection-route-check"><input type="checkbox" class="collection-route-option" data-sender="${b.id}" data-centre="${c.id}" ${selected.has(key)?'checked':''}><span>Allow</span></label>`;}).join('')}</div>`).join('')||'<p>No active sending branches found.</p>';
 updateCollectionAllocationCount();
}
function updateCollectionAllocationCount(){const n=document.querySelectorAll('.collection-route-option:checked').length;const el=$('collectionAllocationCount');if(el)el.textContent=`${n} route${n===1?'':'s'} selected`;}
async function loadCollectionBranchAllocation(){
 const panel=$('collectionBranchAllocationPanel');if(!panel)return;const allowed=['admin','management'].includes(String(profile?.role||'').toLowerCase());show('collectionBranchAllocationPanel',allowed);if(!allowed)return;
 const staff=employeeRecords.filter(e=>e.active&&/collection/i.test(e.designation||''));const select=$('collectionAllocationEmployee');const previous=select.value;
 select.innerHTML='<option value="">Select collection staff</option>'+staff.map(e=>`<option value="${e.id}">${esc(e.full_name)} ${e.auth_user_id?'(Login active)':'(No login)'}</option>`).join('');
 if(previous&&staff.some(e=>String(e.id)===previous))select.value=previous;if(select.value)await refreshCollectionAllocationSelection();else renderCollectionRouteMatrix([]);
}
async function refreshCollectionAllocationSelection(){const id=$('collectionAllocationEmployee')?.value;collectionAllocationMessage('');if(!id){renderCollectionRouteMatrix([]);return;}
 const {data,error}=await db.from('b2b_collection_staff_routes').select('sender_branch_id,processing_centre_id,active').eq('employee_id',Number(id));
 if(error){collectionAllocationMessage(error.message||'Unable to load route allocations. Run the route allocation SQL migration first.');renderCollectionRouteMatrix([]);return;}renderCollectionRouteMatrix((data||[]).filter(x=>x.active));}
$('collectionAllocationEmployee')?.addEventListener('change',()=>void refreshCollectionAllocationSelection());
$('collectionAllocationBranches')?.addEventListener('change',e=>{if(e.target.matches('.collection-route-option'))updateCollectionAllocationCount();});
$('collectionAllocationSelectAll')?.addEventListener('click',()=>{document.querySelectorAll('.collection-route-option').forEach(x=>x.checked=true);updateCollectionAllocationCount();});
$('collectionAllocationClear')?.addEventListener('click',()=>{document.querySelectorAll('.collection-route-option').forEach(x=>x.checked=false);updateCollectionAllocationCount();});
$('saveCollectionBranchAllocation')?.addEventListener('click',async()=>{const employeeId=Number($('collectionAllocationEmployee')?.value);const routes=[...document.querySelectorAll('.collection-route-option:checked')].map(x=>({sender_branch_id:Number(x.dataset.sender),processing_centre_id:Number(x.dataset.centre)}));
 if(!employeeId){collectionAllocationMessage('Select a collection staff member first.');return;}if(!routes.length){collectionAllocationMessage('Select at least one sending-branch / processing-centre route.');return;}
 const btn=$('saveCollectionBranchAllocation');btn.disabled=true;const {error}=await db.rpc('b2b_collection_set_staff_routes',{p_employee_id:employeeId,p_routes:routes});btn.disabled=false;
 if(error){collectionAllocationMessage(error.message||'Could not save route allocation.');return;}collectionAllocationMessage(`Saved successfully. ${routes.length} route${routes.length===1?'':'s'} allocated.`,true);await refreshCollectionAllocationSelection();});

async function addEmployee(e) {
  e.preventDefault();
  if(!['admin','management'].includes(String(profile?.role||'').toLowerCase())){employeeMessage('employeeMsg','Only Admin or Management can manage employee records.');return;}
  const wasEditing=Boolean(employeeEditingId);
  const actionPin=$('employeeActionPin')?.value.trim()||'';if(!wasEditing&&!/^\d{4}$/.test(actionPin)){employeeMessage('employeeMsg','Set a 4-digit employee passkey when creating the employee.');return;}if(actionPin&&!/^\d{4}$/.test(actionPin)){employeeMessage('employeeMsg','Employee passkey must contain exactly 4 digits.');return;}const payload={full_name:$('employeeName').value.trim(),employee_code:$('employeeCode').value.trim()||null,branch_id:Number($('employeeBranch').value),designation:$('employeeDesignation').value.trim(),department:$('employeeDepartment')?.value||null,mobile:$('employeeMobile')?.value.trim()||null,login_email:$('employeeEmail').value.trim().toLowerCase()||null,active:true};
  try {
    let result;
    let savedEmployeeId=employeeEditingId;if(employeeEditingId) result=await db.from('employee_directory').update(payload).eq('id',employeeEditingId);
    else {payload.created_by=user.id;result=await db.from('employee_directory').insert(payload).select('id').single();savedEmployeeId=result.data?.id;}
    if(result.error) throw result.error;
    if(actionPin){const pinResult=await db.rpc('employee_set_action_pin',{p_employee_id:Number(savedEmployeeId),p_pin:actionPin});if(pinResult.error)throw pinResult.error;}
    employeeEditingId=null;$('employeeForm').reset();$('employeeFormTitle').textContent='Add employee';$('employeeSubmitButton').textContent='Add employee';$('employeeCancelEdit').classList.add('hidden');$('employeeBranch').value=String(profile.branch_id||branches[0]?.id||'');
    employeeMessage('employeeMsg', wasEditing?'Employee updated successfully.':'Employee added successfully.',true); await loadEmployeeModule();
  } catch(err){employeeMessage('employeeMsg',err.message||'Could not save employee.');}
}
function handleEmployeeDirectoryAction(event){
 const btn=event.target.closest('[data-employee-action]');if(!btn)return;
 const emp=employeeRecords.find(x=>String(x.id)===String(btn.dataset.id));if(!emp)return;
 if(btn.dataset.employeeAction==='edit'){
  employeeEditingId=String(emp.id);$('employeeFormTitle').textContent='Edit employee';$('employeeSubmitButton').textContent='Save changes';$('employeeCancelEdit').classList.remove('hidden');
  $('employeeName').value=emp.full_name||'';$('employeeCode').value=emp.employee_code||'';$('employeeBranch').value=String(emp.branch_id);$('employeeDesignation').value=emp.designation||'';$('employeeEmail').value=emp.login_email||'';$('employeeDepartment').value=emp.department||'Non-Technical';$('employeeMobile').value=emp.mobile||'';$('employeeForm').scrollIntoView({behavior:'smooth',block:'center'});return;
 }
 if(btn.dataset.employeeAction==='login') createEmployeeLogin(emp);
}
async function createEmployeeLogin(emp){
 if(!['admin','management'].includes(String(profile?.role||'').toLowerCase()))return;
 const email=(emp.login_email||prompt('Enter employee login email:', '')||'').trim().toLowerCase();if(!email)return;
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)){alert('Enter a valid email address.');return;}
 const password=prompt(emp.auth_user_id?'Enter a new temporary password (minimum 8 characters):':'Set a temporary password for '+emp.full_name+' (minimum 8 characters):','');if(password===null)return;
 if(password.length<8){alert('Password must contain at least 8 characters.');return;}
 try{
  const result=await callAdminUserFunction({action:'employee_create',employee_id:emp.id,email,password});
  alert(`Login created for ${emp.full_name}.\nEmail: ${email}\nTemporary password: ${password}\nAsk the employee to sign in and change the password.`);
  await loadEmployeeModule();
 }catch(err){alert(err.message||'Could not create employee login.');}
}

async function submitEmployeeActivity(e) {
  e.preventDefault();
  const employee=employeeRecords.find(x=>String(x.id)===$('activityEmployee').value);
  if(!employee){employeeMessage('activityMsg','Select an active employee first.');return;}
  const isOwn=employee.auth_user_id===user.id;
  const sameBranch=Number(employee.branch_id)===Number(profile.branch_id);
  if(!canManageEmployees() && !isOwn && !(String(profile.role).toLowerCase()==='branch_manager' && sameBranch)){employeeMessage('activityMsg','You are not permitted to submit activity for this employee.');return;}
  const payload={employee_id:employee.id,branch_id:employee.branch_id,activity_date:$('activityDate').value,sales_contribution:Number($('activitySales').value||0),patients_handled:Number($('activityPatients').value||0),doctor_calls:Number($('activityDoctorCalls').value||0),followups_completed:Number($('activityFollowups').value||0),home_collections:Number($('activityHomeCollections').value||0),tasks_completed:Number($('activityTasks').value||0),remarks:$('activityRemarks').value.trim()||null,submitted_by:user.id};
  try {const {error}=await db.from('employee_activity_reports').insert(payload);if(error)throw error;$('activityForm').reset();$('activityDate').value=today;employeeMessage('activityMsg','Activity report submitted.',true);await loadEmployeeActivities();}
  catch(err){employeeMessage('activityMsg',err.message||'Could not submit activity report.');}
}
async function loadEmployeeActivities() {
  try {
    const {data,error}=await db.from('employee_activity_reports').select('id,employee_id,activity_date,sales_contribution,patients_handled,doctor_calls,followups_completed,home_collections,tasks_completed,remarks').order('activity_date',{ascending:false}).limit(100);
    if(error) throw error;
    const map=new Map(employeeRecords.map(e=>[String(e.id),e]));
    $('activityRows').innerHTML=(data||[]).map(r=>`<tr><td>${esc(r.activity_date)}</td><td>${esc(map.get(String(r.employee_id))?.full_name||'Employee')}</td><td>${money(r.sales_contribution)}</td><td>${Number(r.patients_handled||0)}</td><td>${Number(r.doctor_calls||0)}</td><td>${Number(r.followups_completed||0)}</td><td>${Number(r.home_collections||0)}</td><td>${Number(r.tasks_completed||0)}</td><td>${esc(r.remarks||'—')}</td></tr>`).join('')||'<tr><td colspan="9">No activity reports submitted yet.</td></tr>';
  } catch(err) { $('activityRows').innerHTML=`<tr><td colspan="9">Activity reports unavailable: ${esc(err.message||err)}. Check that the employee schema was installed.</td></tr>`; }
}


async function loadEmployeeTargets() {
  const body=$('employeeTargetRows'); if(!body) return;
  try {
    const {data,error}=await db.from('employee_targets').select('id,employee_id,target_month,sales_target,doctor_calls_target,followups_target,home_collections_target,tasks_target').order('target_month',{ascending:false}).limit(300);
    if(error) throw error;
    const names=new Map(employeeRecords.map(e=>[String(e.id),e.full_name]));
    body.innerHTML=(data||[]).map(t=>`<tr><td>${esc(t.target_month)}</td><td>${esc(names.get(String(t.employee_id))||'Employee')}</td><td>${money(t.sales_target)}</td><td>${Number(t.doctor_calls_target||0)}</td><td>${Number(t.followups_target||0)}</td><td>${Number(t.home_collections_target||0)}</td><td>${Number(t.tasks_target||0)}</td></tr>`).join('')||'<tr><td colspan="7">No monthly targets saved yet.</td></tr>';
    await loadSelectedEmployeeTarget();
  } catch(err) { body.innerHTML=`<tr><td colspan="7">Could not load targets: ${esc(err.message||err)}</td></tr>`; }
}

async function loadSelectedEmployeeTarget() {
  if(!$('targetEmployee')?.value || !$('targetMonth')?.value) return;
  const month=$('targetMonth').value+'-01';
  try {
    const {data,error}=await db.from('employee_targets').select('sales_target,doctor_calls_target,followups_target,home_collections_target,tasks_target').eq('employee_id',Number($('targetEmployee').value)).eq('target_month',month).maybeSingle();
    if(error) throw error;
    $('targetSales').value=data?.sales_target??0; $('targetDoctorCalls').value=data?.doctor_calls_target??0; $('targetFollowups').value=data?.followups_target??0; $('targetHomeCollections').value=data?.home_collections_target??0; $('targetTasks').value=data?.tasks_target??0;
  } catch(err) { employeeMessage('employeeTargetMsg','Could not load existing target: '+(err.message||err)); }
}

async function saveEmployeeTarget(e) {
  e.preventDefault();
  if(!canManageEmployees()) { employeeMessage('employeeTargetMsg','Only authorised management or admin users can set targets.'); return; }
  const employeeId=Number($('targetEmployee').value); const month=$('targetMonth').value+'-01';
  if(!employeeId || !$('targetMonth').value) { employeeMessage('employeeTargetMsg','Select an employee and month.'); return; }
  const payload={employee_id:employeeId,target_month:month,sales_target:Number($('targetSales').value||0),doctor_calls_target:Number($('targetDoctorCalls').value||0),followups_target:Number($('targetFollowups').value||0),home_collections_target:Number($('targetHomeCollections').value||0),tasks_target:Number($('targetTasks').value||0),set_by:user.id};
  try {
    const {data:existing,error:findError}=await db.from('employee_targets').select('id').eq('employee_id',employeeId).eq('target_month',month).maybeSingle();
    if(findError) throw findError;
    const result=existing ? await db.from('employee_targets').update(payload).eq('id',existing.id) : await db.from('employee_targets').insert(payload);
    if(result.error) throw result.error;
    employeeMessage('employeeTargetMsg','Monthly target saved successfully.',true);
    await loadEmployeeTargets();
  } catch(err) { employeeMessage('employeeTargetMsg',err.message||'Could not save target. Check target-table permissions and RLS policies.'); }
}


// ================= FINANCIAL INTELLIGENCE (Admin + Management only) =================
const FINANCIAL_CATEGORIES = [
  'Operating income','Discounts and adjustments','Direct laboratory costs','Outsourced tests / B2B','Subcontractor costs',
  'Employee costs','Rent and premises','Head-office / shared overhead','Doctor / professional fees','Marketing and advertising',
  'Office and administration','Travel and conveyance','Utilities and housekeeping','Repairs and maintenance','Other operating expenses',
  'Non-operating income','Finance costs','Depreciation','Tax','Profit distribution / share','Other non-operating expense','Unmapped / review required'
];
const FINANCIAL_BEHAVIOURS=['Not applicable','Fixed','Variable','Semi-variable','Shared overhead','Profit distribution'];
let activeFinancialReport=null, activeFinancialLines=[];
let financialAnalysisRows=[], financialAnalysisLines=[];
async function loadFinancialManagementAnalysis(){
  if(!financialAllowed()||!db)return;
  $('financialManagementNote').textContent='Loading approved financial statements…';
  try{
    const from=$('financialAnalysisFrom').value,to=$('financialAnalysisTo').value;
    let q=db.from('financial_reports').select('*').eq('status','approved').order('period_start',{ascending:true}).limit(2000);
    if(from)q=q.gte('period_start',`${from}-01`);if(to){const [y,m]=to.split('-').map(Number);const lastDay=new Date(y,m,0).getDate();const end=`${y}-${String(m).padStart(2,'0')}-${String(lastDay).padStart(2,'0')}`;q=q.lte('period_end',end);}
    const {data:reports,error}=await q;if(error)throw error;
    financialAnalysisRows=reports||[];
    const ids=financialAnalysisRows.map(r=>r.id);
    financialAnalysisLines=[];
    if(ids.length){const {data:lines,error:le}=await db.from('financial_report_lines').select('report_id,account_name,amount,mapped_category,expense_behaviour,variable_component_pct,section').in('report_id',ids);if(le)throw le;financialAnalysisLines=lines||[];}
    renderFinancialManagementAnalysis();
  }catch(err){$('financialManagementNote').textContent='Could not load management analysis: '+(err.message||err);}
}
function financialTotals(r){const t=r.extracted_totals||{};const income=Number(t['Total for Operating Income']||0),cogs=Number(t['Total for Cost of Goods Sold']||0),gross=Number(t['Gross Profit']??income-cogs),opex=Number(t['Total for Operating Expense']||0),op=Number(t['Operating Profit']??gross-opex),nonInc=Number(t['Total for Non Operating Income']||0),nonExp=Number(t['Total for Non Operating Expense']||0);return {income,cogs,gross,opex,op,nonInc,nonExp};}
function renderFinancialManagementAnalysis(){
  if(!financialAllowed())return;
  const network=$('financialAnalysisNetwork').value||'ALL';
  const branchSelect=$('financialAnalysisBranch');
  const availableBranches=(branches||[]).filter(b=>network==='ALL'||String(b.network||'').toUpperCase()===network).sort((a,b)=>String(a.branch_name).localeCompare(String(b.branch_name)));
  const previousBranch=branchSelect.value||'ALL';
  branchSelect.innerHTML='<option value="ALL">All branches</option>'+availableBranches.map(b=>`<option value="${esc(b.id)}">${esc(b.branch_name)} · ${esc(b.network||'')}</option>`).join('');
  branchSelect.value=availableBranches.some(b=>String(b.id)===String(previousBranch))?previousBranch:'ALL';
  const chosenBranch=branchSelect.value;
  const selected=financialAnalysisRows.filter(r=>{const b=branches.find(x=>String(x.id)===String(r.branch_id));return (network==='ALL'||String(b?.network||'').toUpperCase()===network)&&(chosenBranch==='ALL'||String(r.branch_id)===String(chosenBranch));});
  const ids=new Set(selected.map(r=>r.id));const lines=financialAnalysisLines.filter(l=>ids.has(l.report_id));
  const records=selected.map(r=>{const b=branches.find(x=>String(x.id)===String(r.branch_id));const t=financialTotals(r);const ll=lines.filter(l=>l.report_id===r.id);const shares=ll.filter(l=>l.mapped_category==='Profit distribution / share'||l.expense_behaviour==='Profit distribution').reduce((a,l)=>a+Number(l.amount||0),0);const nonOpOther=Math.max(0,t.nonExp-shares);const available=t.op+t.nonInc-nonOpOther;const retained=available-shares;let fixed=0,variable=0;ll.filter(l=>['Cost of Goods Sold','Operating Expense'].includes(l.section||'')&&!['Profit distribution','Not applicable'].includes(l.expense_behaviour)).forEach(l=>{const amount=Number(l.amount||0),v=Number(l.variable_component_pct??(l.expense_behaviour==='Variable'?100:l.expense_behaviour==='Fixed'?0:50));variable+=amount*v/100;fixed+=amount*(1-v/100);});const cmr=t.income?(t.income-variable)/t.income:0;return {...t,report:r,branch:b,shares,available,retained,fixed,variable,cmr,be:cmr>0?fixed/cmr:null};});
  const sum=k=>records.reduce((a,r)=>a+Number(r[k]||0),0);const income=sum('income'),gross=sum('gross'),opex=sum('opex'),op=sum('op'),shares=sum('shares'),available=sum('available'),retained=sum('retained'),fixed=sum('fixed'),variable=sum('variable');const cmr=income?records.reduce((a,r)=>a+(r.income-r.variable),0)/income:0;const be=cmr>0?fixed/cmr:null;const planned=Math.max(0,Number($('financialPlannedDistribution').value||0));const adjusted=cmr>0?(fixed+planned)/cmr:null;
  $('financialManagementKpis').innerHTML=[['Approved statements',records.length],['Operating income',money(income)],['Gross profit',money(gross)],['Operating profit',money(op)],['Profit distributed',money(shares)],['Retained after distribution',money(retained)]].map(([k,v])=>`<article><span>${k}</span><strong>${v}</strong></article>`).join('');
  const distributionLines=lines.filter(l=>l.mapped_category==='Profit distribution / share'||l.expense_behaviour==='Profit distribution');const distributionTotal=distributionLines.reduce((a,l)=>a+Number(l.amount||0),0);$('financialDistributionTotal').textContent=money(distributionTotal);const recipientTotals=new Map();distributionLines.forEach(l=>{const recipient=String(l.account_name||'Unspecified recipient');recipientTotals.set(recipient,(recipientTotals.get(recipient)||0)+Number(l.amount||0));});$('financialDistributionSummary').innerHTML=[...recipientTotals.entries()].sort((a,b)=>b[1]-a[1]).map(([recipient,amount])=>`<tr><td><strong>${esc(recipient)}</strong></td><td>${money(amount)}</td><td>${distributionTotal?(amount/distributionTotal*100).toFixed(2)+'%':'—'}</td></tr>`).join('')||'<tr><td colspan="3">No profit-share entries found in the selected approved reports. Check account mappings in the report review.</td></tr>';$('financialDistributionRows').innerHTML=distributionLines.map(l=>{const rr=records.find(r=>String(r.report.id)===String(l.report_id));const recipient=String(l.account_name||'Unspecified recipient');const month=String(rr?.report?.period_start||'').slice(0,7)||'Month not set';return `<tr><td>${esc(month)}</td><td><strong>${esc(recipient)}</strong></td><td>${esc(rr?.branch?.branch_name||rr?.report.location_label||'—')}</td><td>${esc(rr?.branch?.network||'—')}</td><td>${money(l.amount)}</td><td>${distributionTotal?(Number(l.amount||0)/distributionTotal*100).toFixed(2)+'%':'—'}</td></tr>`;}).join('')||'<tr><td colspan="6">No profit-share entries found in the selected approved reports. Check account mappings in the report review.</td></tr>';
  $('financialBreakEvenCards').innerHTML=[['Operating break-even',be===null?'—':money(be)],['Management-adjusted break-even',adjusted===null?'—':money(adjusted)],['Margin of safety',be===null?'—':money(income-be)],['Margin of safety %',be===null||!income?'—':`${((income-be)/income*100).toFixed(2)}%`],['Fixed expense portion',money(fixed)],['Variable expense portion',money(variable)],['Fixed expense ratio',income?`${(fixed/income*100).toFixed(2)}%`:'—'],['Variable expense ratio',income?`${(variable/income*100).toFixed(2)}%`:'—']].map(([k,v])=>`<div><span>${k}</span><strong>${v}</strong></div>`).join('');
  const nets=['UNOMED','NEETHI'].map(n=>{const a=records.filter(r=>String(r.branch?.network||'').toUpperCase()===n);return {n,income:a.reduce((s,r)=>s+r.income,0),gross:a.reduce((s,r)=>s+r.gross,0),op:a.reduce((s,r)=>s+r.op,0),shares:a.reduce((s,r)=>s+s.shares,0),count:a.length};});
  $('financialNetworkComparison').innerHTML=nets.map(n=>`<div class="financial-network-card"><h5>${n.n}</h5><strong>${money(n.income)}</strong><span>Operating income · ${n.count} approved statements</span><div>Gross profit <b>${money(n.gross)}</b></div><div>Operating profit <b>${money(n.op)}</b></div><div>Profit distributed <b>${money(n.shares)}</b></div></div>`).join('');
  const byBranch=new Map();records.forEach(r=>{const key=String(r.report.branch_id);if(!byBranch.has(key))byBranch.set(key,{branch:r.branch?.branch_name||r.report.location_label||'Branch',network:r.branch?.network||'—',income:0,gross:0,opex:0,op:0,shares:0,retained:0,count:0});const a=byBranch.get(key);['income','gross','opex','op','shares','retained'].forEach(k=>a[k]+=r[k]);a.count++;});
  const ranked=[...byBranch.values()].sort((a,b)=>b.op-a.op);$('financialProfitabilityRows').innerHTML=ranked.map((r,i)=>`<tr><td>${i+1}</td><td>${esc(r.branch)}</td><td>${esc(r.network)}</td><td>${money(r.income)}</td><td>${money(r.gross)}</td><td>${money(r.opex)}</td><td>${money(r.op)}</td><td>${r.income?(r.op/r.income*100).toFixed(2)+'%':'—'}</td><td>${money(r.shares)}</td><td>${money(r.retained)}</td></tr>`).join('')||'<tr><td colspan="10">No approved reports in this period.</td></tr>';
  const months=new Map();records.forEach(r=>{const m=String(r.report.period_start||'').slice(0,7);if(!months.has(m))months.set(m,{income:0,gross:0,opex:0,op:0,shares:0,retained:0});const a=months.get(m);['income','gross','opex','op','shares','retained'].forEach(k=>a[k]+=r[k]);});
  $('financialMonthlyRows').innerHTML=[...months.entries()].sort((a,b)=>a[0].localeCompare(b[0])).map(([m,r])=>`<tr><td>${esc(m)}</td><td>${money(r.income)}</td><td>${money(r.gross)}</td><td>${money(r.opex)}</td><td>${money(r.op)}</td><td>${money(r.shares)}</td><td>${money(r.retained)}</td></tr>`).join('')||'<tr><td colspan="7">No approved monthly reports loaded.</td></tr>';
  $('financialManagementNote').textContent=`Showing ${records.length} approved branch-month statement(s). ${selected.length<financialAnalysisRows.length?'Branch/network filters applied. ':''}Profit share is excluded from operating expenses. Management-adjusted break-even includes only the optional planned distribution entered above. Multiple months are aggregated; use the monthly table for month-by-month and YTD review.`;
}
function exportFinancialAnalysisCsv(){
 const headers=['Branch','Network','Month','Operating income','Gross profit','Operating expenses','Operating profit','Operating margin %','Profit distributed','Profit available before distribution','Retained after distribution'];const rows=financialAnalysisRows.filter(r=>{const b=branches.find(x=>String(x.id)===String(r.branch_id));const network=$('financialAnalysisNetwork').value||'ALL',branch=$('financialAnalysisBranch').value||'ALL';return (network==='ALL'||String(b?.network||'').toUpperCase()===network)&&(branch==='ALL'||String(r.branch_id)===branch);}).map(r=>{const t=financialTotals(r),b=branches.find(x=>String(x.id)===String(r.branch_id)),ll=financialAnalysisLines.filter(l=>l.report_id===r.id),sh=ll.filter(l=>l.mapped_category==='Profit distribution / share'||l.expense_behaviour==='Profit distribution').reduce((a,l)=>a+Number(l.amount||0),0),available=t.op+t.nonInc-Math.max(0,t.nonExp-sh);return [b?.branch_name||r.location_label,b?.network,String(r.period_start||'').slice(0,7),t.income,t.gross,t.opex,t.op,t.income?t.op/t.income*100:0,sh,available,available-sh];});const csv=[headers,...rows].map(row=>row.map(v=>'"'+String(v??'').replace(/"/g,'""')+'"').join(',')).join('\r\n');const blob=new Blob(['\ufeff'+csv],{type:'text/csv;charset=utf-8;'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='UNOMED_NEETHI_Financial_Analysis.csv';a.click();URL.revokeObjectURL(url);
}
function financialAllowed(){return ['admin','management'].includes(String(profile?.role||'').toLowerCase());}
function normaliseAccount(s){return String(s||'').trim().toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();}
function guessFinancialMapping(name,section){
  const n=normaliseAccount(name);
  if(/profit share|share distribution|partner share/.test(n)) return {category:'Profit distribution / share',behaviour:'Profit distribution',variablePct:0};
  if(/test out source|outsourc/.test(n)) return {category:'Outsourced tests / B2B',behaviour:'Variable',variablePct:100};
  if(/subcontract/.test(n)) return {category:'Subcontractor costs',behaviour:'Variable',variablePct:100};
  if(/cost of goods|reagent|consumable|testing material/.test(n)) return {category:'Direct laboratory costs',behaviour:'Variable',variablePct:100};
  if(/salary|salaries|wage|staff/.test(n)) return {category:'Employee costs',behaviour:'Semi-variable',variablePct:50};
  if(/rent/.test(n)) return {category:'Rent and premises',behaviour:'Fixed',variablePct:0};
  if(/ho expense|head office|corporate/.test(n)) return {category:'Head-office / shared overhead',behaviour:'Shared overhead',variablePct:50};
  if(/dr fee|doctor fee|professional fee/.test(n)) return {category:'Doctor / professional fees',behaviour:'Semi-variable',variablePct:50};
  if(/advertis|marketing|promotion/.test(n)) return {category:'Marketing and advertising',behaviour:'Semi-variable',variablePct:50};
  if(/office supplies|printing|stationery|admin/.test(n)) return {category:'Office and administration',behaviour:'Semi-variable',variablePct:50};
  if(/travel|conveyance/.test(n)) return {category:'Travel and conveyance',behaviour:'Variable',variablePct:100};
  if(/clean|haritha|electric|water|utility/.test(n)) return {category:'Utilities and housekeeping',behaviour:'Semi-variable',variablePct:50};
  if(section==='Operating Income') return {category:/discount/.test(n)?'Discounts and adjustments':'Operating income',behaviour:'Not applicable',variablePct:0};
  if(section==='Non Operating Income') return {category:'Non-operating income',behaviour:'Not applicable',variablePct:0};
  if(section==='Non Operating Expense') return {category:'Other non-operating expense',behaviour:'Not applicable',variablePct:0};
  return {category:'Unmapped / review required',behaviour:'Semi-variable',variablePct:50};
}
function financialMessage(text,ok=false){const el=$('financialUploadMsg');if(el){el.textContent=text;el.style.color=ok?'#16764a':'#a21d37';}}
async function extractZohoPdf(file){
  const pdfjs=await import('https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.10.38/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc='https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.10.38/pdf.worker.min.mjs';
  const bytes=new Uint8Array(await file.arrayBuffer()); const pdf=await pdfjs.getDocument({data:bytes}).promise;
  const lines=[];
  for(let pageNo=1;pageNo<=pdf.numPages;pageNo++){
    const page=await pdf.getPage(pageNo); const content=await page.getTextContent(); const grouped=new Map();
    for(const item of content.items){if(!item.str?.trim())continue;const y=Math.round(item.transform?.[5]||0);let key=[...grouped.keys()].find(k=>Math.abs(k-y)<=2);if(key===undefined){key=y;grouped.set(key,[]);}grouped.get(key).push({x:item.transform?.[4]||0,text:item.str.trim()});}
    [...grouped.entries()].sort((a,b)=>b[0]-a[0]).forEach(([y,items])=>lines.push({page:pageNo,text:items.sort((a,b)=>a.x-b.x).map(x=>x.text).join(' ').replace(/\s+/g,' ').trim()}));
  }
  const all=lines.map(x=>x.text); const periodText=all.find(x=>/From\s+\d{2}\/\d{2}\/\d{4}\s+To\s+\d{2}\/\d{2}\/\d{4}/i.test(x))||'';
  const periodMatch=periodText.match(/From\s+(\d{2})\/(\d{2})\/(\d{4})\s+To\s+(\d{2})\/(\d{2})\/(\d{4})/i);
  const locationLine=all.find(x=>/^Location\s*:/i.test(x))||'';
  const amountRe=/\(?-?\s*\d[\d,]*\.\d{2}\)?\s*$/;
  let section='', accounts=[]; const totals={};
  const sectionNames=['Operating Income','Cost of Goods Sold','Operating Expense','Non Operating Income','Non Operating Expense','Other Comprehensive Income'];
  for(const raw of all){
    const line=raw.replace(/\s+/g,' ').trim(); if(!line)continue;
    const sec=sectionNames.find(s=>line.toLowerCase()===s.toLowerCase()); if(sec){section=sec;continue;}
    const totalMatch=line.match(/^(Total for (Operating Income|Cost of Goods Sold|Operating Expense|Non Operating Income|Non Operating Expense|Other Comprehensive Income)|Gross Profit|Operating Profit|Net Profit\/Loss)\s+([\d,.-]+\.\d{2})$/i);
    if(totalMatch){const label=totalMatch[1];totals[label]=parseFinancialAmount(totalMatch[3]);continue;}
    if(!amountRe.test(line))continue;
    const match=line.match(/(\(?-?\s*\d[\d,]*\.\d{2}\)?)\s*$/); if(!match)continue;
    let account=line.slice(0,match.index).trim(); account=account.replace(/^\d+\s+/,'').trim();
    if(!account || /^(account|sales|discount|total|gross profit|operating profit|net profit|amount|date|location)$/i.test(account))continue;
    if(/^(UNOMED MEDICAL|Profit and Loss|Basis:|From |Location:|Account Code)/i.test(account))continue;
    const amount=parseFinancialAmount(match[1]);
    if(section && !/^Other Comprehensive Income$/.test(section)) accounts.push({account_name:account,amount,section});
  }
  // Remove repeated PDF text-layer entries while preserving separate accounts with different values.
  const unique=new Map();accounts.forEach(a=>unique.set([normaliseAccount(a.account_name),a.amount,a.section].join('|'),a));
  return {accounts:[...unique.values()],totals,periodStart:periodMatch?`${periodMatch[3]}-${periodMatch[2]}-${periodMatch[1]}`:null,periodEnd:periodMatch?`${periodMatch[6]}-${periodMatch[5]}-${periodMatch[4]}`:null,location:locationLine.replace(/^Location\s*:\s*/i,''),pageCount:pdf.numPages};
}
async function extractFinancialSpreadsheet(file){
  const XLSX=await import('https://cdn.jsdelivr.net/npm/xlsx@0.18.5/+esm');
  const data=new Uint8Array(await file.arrayBuffer());
  const wb=XLSX.read(data,{type:'array',cellDates:true});
  const accounts=[],totals={};
  const sectionNames=['Operating Income','Cost of Goods Sold','Operating Expense','Non Operating Income','Non Operating Expense','Other Comprehensive Income'];
  const sectionPattern=s=>sectionNames.find(x=>String(s||'').trim().toLowerCase()===x.toLowerCase());
  let periodStart=null,periodEnd=null,location='';
  const dateToIso=v=>{if(v instanceof Date&&!isNaN(v))return `${v.getFullYear()}-${String(v.getMonth()+1).padStart(2,'0')}-${String(v.getDate()).padStart(2,'0')}`;const d=String(v||'').match(/(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})/);return d?`${d[3]}-${String(d[2]).padStart(2,'0')}-${String(d[1]).padStart(2,'0')}`:null;};
  for(const sheetName of wb.SheetNames){
    const ws=wb.Sheets[sheetName];const rows=XLSX.utils.sheet_to_json(ws,{header:1,raw:true,defval:''});
    let section='';
    for(const row of rows){
      const cells=row.map(v=>String(v??'').trim()).filter(v=>v!=='');if(!cells.length)continue;
      const joined=cells.join(' ');
      if(/\bFrom\s*:?\s*\d{1,2}[\/-]\d{1,2}[\/-]\d{4}\s+To\s*:?\s*\d{1,2}[\/-]\d{1,2}[\/-]\d{4}/i.test(joined)){
        const m=joined.match(/From\s*:?\s*(\d{1,2}[\/-]\d{1,2}[\/-]\d{4})\s+To\s*:?\s*(\d{1,2}[\/-]\d{1,2}[\/-]\d{4})/i);if(m){periodStart=dateToIso(m[1]);periodEnd=dateToIso(m[2]);}
      }
      if(/^Location\s*:/i.test(joined))location=joined.replace(/^Location\s*:\s*/i,'');
      const sec=sectionPattern(cells[0]);if(sec){section=sec;continue;}
      const norm=joined.toLowerCase();
      const totalLabel=['Total for Operating Income','Total for Cost of Goods Sold','Total for Operating Expense','Total for Non Operating Income','Total for Non Operating Expense','Gross Profit','Operating Profit','Net Profit/Loss'];
      const total=totalLabel.find(x=>norm.startsWith(x.toLowerCase()));
      if(total){const nums=row.filter(v=>typeof v==='number'||/^-?[\d,]+(?:\.\d+)?$/.test(String(v).trim()));if(nums.length)totals[total]=parseFinancialAmount(nums[nums.length-1]);continue;}
      if(!section||section==='Other Comprehensive Income')continue;
      // Zoho XLSX/CSV commonly places account text in the first non-empty cell and amount in the last numeric cell.
      let amountIndex=-1,amount=0;
      for(let i=row.length-1;i>=0;i--){const v=row[i];if(typeof v==='number'&&Number.isFinite(v)){amountIndex=i;amount=v;break;}if(typeof v==='string'&&/^-?\(?\s*[\d,]+(?:\.\d+)?\s*\)?$/.test(v.trim())){amountIndex=i;amount=parseFinancialAmount(v);break;}}
      if(amountIndex<0)continue;
      const account=cells.find(v=>!/^\d{1,2}[\/-]\d{1,2}[\/-]\d{4}$/.test(v)&&!/^₹?\s*-?[\d,]+(?:\.\d+)?$/.test(v)&&!/^\(?-?[\d,]+(?:\.\d+)?\)?$/.test(v));
      if(!account||/^(account|amount|total|gross profit|operating profit|net profit\/loss)$/i.test(account))continue;
      if(/^(profit and loss|statement of profit|basis:|from |to |location:|account code)/i.test(account))continue;
      accounts.push({account_name:account,amount,section});
    }
  }
  const unique=new Map();accounts.forEach(a=>unique.set([normaliseAccount(a.account_name),a.amount,a.section].join('|'),a));
  return {accounts:[...unique.values()],totals,periodStart,periodEnd,location,pageCount:wb.SheetNames.length};
}
function parseFinancialAmount(v){let s=String(v||'').replace(/[₹,\s()]/g,'');let n=Number(s);if(String(v).includes('('))n=-Math.abs(n);return Number.isFinite(n)?n:0;}
async function uploadFinancialPdf(){
  if(!financialAllowed()){financialMessage('Only Admin and Management users can upload financial statements.');return;}
  const branchId=$('financialBranch').value, month=$('financialPeriod').value, file=$('financialPdf').files?.[0];
  if(!branchId||!month||!file){financialMessage('Select a reporting branch, financial month and P&L file.');return;}
  const ext=file.name.toLowerCase().split('.').pop();
  if(!['pdf','xlsx','xls','csv'].includes(ext)){financialMessage('Supported files are PDF, XLSX, XLS and CSV.');return;}
  if(file.size>15*1024*1024){financialMessage('File size must be 15 MB or less.');return;}
  $('financialUploadBtn').disabled=true;financialMessage(`Reading ${ext.toUpperCase()} P&L statement and extracting account lines…`);
  try{
    const extracted=ext==='pdf'?await extractZohoPdf(file):await extractFinancialSpreadsheet(file);
    if(!extracted.accounts.length)throw new Error(`No P&L account rows were detected in this ${ext.toUpperCase()} file. Check that it contains account names, section headings and numeric amounts.`);
    const [yy,mm]=month.split('-').map(Number);const start=`${yy}-${String(mm).padStart(2,'0')}-01`;const end=`${yy}-${String(mm).padStart(2,'0')}-${String(new Date(yy,mm,0).getDate()).padStart(2,'0')}`;
    if(extracted.periodStart&&extracted.periodStart!==start)throw new Error(`File period starts ${extracted.periodStart}, but selected month is ${month}. Please select the matching month.`);
    const branch=branches.find(b=>String(b.id)===String(branchId));const path=`${branchId}/${month}/${Date.now()}_${file.name.replace(/[^a-zA-Z0-9._-]/g,'_')}`;
    const contentType=file.type||({'pdf':'application/pdf','xlsx':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','xls':'application/vnd.ms-excel','csv':'text/csv'}[ext]);
    const {error:uploadError}=await db.storage.from('financial-pnl').upload(path,file,{contentType,upsert:false});if(uploadError)throw uploadError;
    const reportPayload={branch_id:branchId,period_start:extracted.periodStart||start,period_end:extracted.periodEnd||end,source_filename:file.name,storage_path:path,status:'review',uploaded_by:user.id,location_label:extracted.location||branch?.branch_name||'',extracted_totals:extracted.totals,extracted_page_count:extracted.pageCount};
    const {data:report,error:reportError}=await db.from('financial_reports').insert(reportPayload).select('*').single();if(reportError)throw reportError;
    const {data:savedMappings,error:mappingError}=await db.from('financial_account_mappings').select('account_name_normalized,category,expense_behaviour,variable_component_pct').eq('is_active',true);if(mappingError)throw mappingError;
    const mappingMap=new Map((savedMappings||[]).map(m=>[m.account_name_normalized,m]));
    const rows=extracted.accounts.map(a=>{const saved=mappingMap.get(normaliseAccount(a.account_name));const guess=saved?{category:saved.category,behaviour:saved.expense_behaviour,variablePct:Number(saved.variable_component_pct??50)}:guessFinancialMapping(a.account_name,a.section);return {report_id:report.id,account_name:a.account_name,amount:a.amount,section:a.section,mapped_category:guess.category,expense_behaviour:guess.behaviour,variable_component_pct:guess.variablePct??50,mapping_status:saved?'reviewed':guess.category==='Unmapped / review required'?'needs_review':'suggested'};});
    const {error:lineError}=await db.from('financial_report_lines').insert(rows);if(lineError)throw lineError;
    $('financialPdf').value='';financialMessage(`Extracted ${rows.length} account lines from ${file.name} for ${branch?.branch_name||'selected branch'}. Please review mappings and verify totals before approval.`,true);await loadFinancialReports();await openFinancialReview(report.id);
  }catch(err){financialMessage(`Upload/extraction failed: ${err.message||err}. If the file was uploaded before the error, check the report register before retrying.`);}
  finally{$('financialUploadBtn').disabled=false;}
}
async function loadFinancialReports(){
  if(!financialAllowed()||!db)return;
  $('financialReportRows').innerHTML='<tr><td colspan="9">Loading financial reports…</td></tr>';
  try{
    let q=db.from('financial_reports').select('*').order('period_start',{ascending:false}).order('created_at',{ascending:false}).limit(250);
    const status=$('financialStatusFilter').value;if(status!=='ALL')q=q.eq('status',status);
    const {data,error}=await q;if(error)throw error;const rows=data||[];const branchMap=new Map(branches.map(b=>[String(b.id),b]));
    $('financialReportRows').innerHTML=rows.map(r=>{const b=branchMap.get(String(r.branch_id));const t=r.extracted_totals||{};return `<tr><td>${esc(String(r.period_start||'').slice(0,7))}</td><td>${esc(b?.branch_name||r.location_label||'Branch')}</td><td>${esc(b?.network||'—')}</td><td>${money(t['Total for Operating Income']||0)}</td><td>${money(t['Gross Profit']||0)}</td><td>${money(t['Operating Profit']||0)}</td><td>${money(t['Net Profit/Loss']||0)}</td><td><span class="financial-status ${esc(r.status)}">${esc(r.status)}</span></td><td><button type="button" class="secondary" data-financial-review="${esc(r.id)}">${r.status==='approved'?'View':'Review'}</button></td></tr>`;}).join('')||'<tr><td colspan="9">No financial statements uploaded yet.</td></tr>';
    const approved=rows.filter(r=>r.status==='approved').length;const pending=rows.filter(r=>r.status==='review').length;
    $('financialKpis').innerHTML=`<article><span>Reports loaded</span><strong>${rows.length}</strong></article><article><span>Awaiting review</span><strong>${pending}</strong></article><article><span>Approved</span><strong>${approved}</strong></article><article><span>Branches covered</span><strong>${new Set(rows.map(r=>r.branch_id)).size}</strong></article>`;
  }catch(err){$('financialReportRows').innerHTML=`<tr><td colspan="9">Could not load reports: ${esc(err.message||err)}. Run the Financial Intelligence SQL setup first.</td></tr>`;}
}
async function openFinancialReview(reportId){
  if(!financialAllowed())return;
  try{
    const {data:report,error}=await db.from('financial_reports').select('*').eq('id',reportId).single();if(error)throw error;
    const {data:lines,error:lineError}=await db.from('financial_report_lines').select('*').eq('report_id',reportId).order('created_at');if(lineError)throw lineError;
    activeFinancialReport=report;activeFinancialLines=lines||[];const branch=branches.find(b=>String(b.id)===String(report.branch_id));
    $('financialReviewTitle').textContent=`${branch?.branch_name||'Branch'} — ${String(report.period_start).slice(0,7)} P&L`;$('financialReviewMeta').textContent=`${report.source_filename} · ${report.status.toUpperCase()} · ${activeFinancialLines.length} account lines`;
    $('financialLineRows').innerHTML=activeFinancialLines.map((l,i)=>`<tr data-financial-line="${esc(l.id)}"><td><strong>${esc(l.account_name)}</strong></td><td>${money(l.amount)}</td><td>${esc(l.section||'—')}</td><td><select data-financial-category>${FINANCIAL_CATEGORIES.map(c=>`<option ${c===l.mapped_category?'selected':''}>${esc(c)}</option>`).join('')}</select></td><td><select data-financial-behaviour>${FINANCIAL_BEHAVIOURS.map(c=>`<option ${c===l.expense_behaviour?'selected':''}>${esc(c)}</option>`).join('')}</select></td><td><input type="number" min="0" max="100" step="1" data-financial-variable-share value="${Number(l.variable_component_pct??50)}" style="width:90px"></td></tr>`).join('');
    renderFinancialReviewSummary(report,activeFinancialLines);$('financialReviewPanel').classList.remove('hidden');$('financialReviewMsg').textContent=report.status==='approved'?'This report is approved. Changes require a new review version.':'Review the suggested mappings and expense behaviour before approval.';
    $('financialApprove').disabled=report.status==='approved';$('financialSaveMapping').disabled=report.status==='approved';
  }catch(err){financialMessage('Could not open financial report: '+(err.message||err));}
}
function renderFinancialReviewSummary(report,lines){
  const t=report.extracted_totals||{};const income=Number(t['Total for Operating Income']||0),cogs=Number(t['Total for Cost of Goods Sold']||0),gross=Number(t['Gross Profit']??income-cogs),opex=Number(t['Total for Operating Expense']||0),op=Number(t['Operating Profit']??gross-opex),nonInc=Number(t['Total for Non Operating Income']||0),nonExp=Number(t['Total for Non Operating Expense']||0),net=Number(t['Net Profit/Loss']??op+nonInc-nonExp);
  const pct=n=>income?`${(n/income*100).toFixed(2)}%`:'—';
  $('financialSummaryCards').innerHTML=[['Operating income',income],['Gross profit',gross],['Operating expenses',opex],['Operating profit',op],['Net profit / loss',net]].map(([k,v])=>`<article><span>${k}</span><strong>${money(v)}</strong><small>${pct(v)} of operating income</small></article>`).join('');
  const costLines=lines.filter(l=>['Cost of Goods Sold','Operating Expense'].includes(l.section||'')&&!['Profit distribution','Not applicable'].includes(l.expense_behaviour));
  const variable=costLines.reduce((s,l)=>s+Number(l.amount||0)*Number(l.variable_component_pct??50)/100,0);
  const fixed=costLines.reduce((s,l)=>s+Number(l.amount||0)*(1-Number(l.variable_component_pct??50)/100),0);
  const contribution=income-variable,cmr=income?contribution/income:0,breakeven=cmr>0?fixed/cmr:null;
  const unclassified=lines.filter(l=>l.mapped_category==='Unmapped / review required').length;
  const shareLines=lines.filter(l=>l.mapped_category==='Profit distribution / share'||l.expense_behaviour==='Profit distribution');
  const shareTotal=shareLines.reduce((sum,l)=>sum+Number(l.amount||0),0);
  const otherNonOperatingExpenses=Math.max(0,nonExp-shareTotal);
  const profitAvailable=op+nonInc-otherNonOperatingExpenses;
  const retainedAfterShares=profitAvailable-shareTotal;
  const shareRows=shareLines.length?shareLines.map(l=>`<div class="financial-share-row"><span>${esc(l.account_name)}</span><strong>${money(l.amount)}</strong><small>${shareTotal?((Number(l.amount||0)/shareTotal)*100).toFixed(2):'0.00'}% of total distribution</small></div>`).join(''):'<p class="financial-share-empty">No profit-share accounts have been mapped yet. Map the relevant Zoho account lines as “Profit distribution / share” to highlight them here.</p>';
  $('financialAnalysis').innerHTML=`<h3>Preliminary management analysis</h3><div class="financial-analysis-grid"><div><span>Gross margin</span><strong>${pct(gross)}</strong></div><div><span>Operating margin</span><strong>${pct(op)}</strong></div><div><span>Net margin</span><strong>${pct(net)}</strong></div><div><span>Classified fixed-cost portion</span><strong>${money(fixed)}</strong></div><div><span>Classified variable-cost portion</span><strong>${money(variable)}</strong></div><div><span>Contribution margin ratio</span><strong>${(cmr*100).toFixed(2)}%</strong></div><div><span>Indicative break-even sales</span><strong>${breakeven===null?'Awaiting classification':money(breakeven)}</strong></div><div><span>Margin of safety</span><strong>${breakeven===null?'—':money(income-breakeven)}</strong></div></div><section class="financial-share-highlight"><div class="financial-share-heading"><div><span class="financial-share-eyebrow">MANAGEMENT ATTENTION</span><h4>Profit share &amp; distribution</h4><p>Shown separately after operating profit — not treated as operating expenses.</p></div><strong class="financial-share-total">${money(shareTotal)}</strong></div><div class="financial-share-grid">${shareRows}</div><div class="financial-share-footer"><div><span>Profit available before distribution</span><strong>${money(profitAvailable)}</strong></div><div><span>Retained after distribution</span><strong>${money(retainedAfterShares)}</strong></div></div></section><p class="financial-caution">Semi-variable and shared-overhead accounts use the editable variable-share percentage (default 50%) to split costs. Validate these percentages and HO allocations with management before relying on break-even. ${unclassified?unclassified+' account(s) remain unmapped. ':''}Profit distributions are shown separately and excluded from operating costs.</p>`;
}
function updateFinancialLinePreview(){if(activeFinancialReport){const lines=[...document.querySelectorAll('#financialLineRows tr')].map((tr,i)=>({...activeFinancialLines[i],mapped_category:tr.querySelector('[data-financial-category]')?.value,expense_behaviour:tr.querySelector('[data-financial-behaviour]')?.value,variable_component_pct:Math.min(100,Math.max(0,Number(tr.querySelector('[data-financial-variable-share]')?.value||0)))}));renderFinancialReviewSummary(activeFinancialReport,lines);}}
async function saveFinancialMappings(){
  if(!activeFinancialReport||activeFinancialReport.status==='approved')return;
  try{
    const rows=[...document.querySelectorAll('#financialLineRows tr')].map(tr=>({id:tr.dataset.financialLine,category:tr.querySelector('[data-financial-category]').value,behaviour:tr.querySelector('[data-financial-behaviour]').value}));
    for(const r of rows){const line=activeFinancialLines.find(x=>x.id===r.id);const {error}=await db.from('financial_report_lines').update({mapped_category:r.category,expense_behaviour:r.behaviour,variable_component_pct:r.variable_component_pct,mapping_status:r.category==='Unmapped / review required'?'needs_review':'reviewed',reviewed_by:user.id}).eq('id',r.id);if(error)throw error;
      const normalized=normaliseAccount(line.account_name);const existing=await db.from('financial_account_mappings').select('id').eq('account_name_normalized',normalized).maybeSingle();if(existing.error)throw existing.error;
      const mapping={account_name:line.account_name,account_name_normalized:normalized,category:r.category,expense_behaviour:r.behaviour,variable_component_pct:r.variable_component_pct,updated_by:user.id};const saved=existing.data?await db.from('financial_account_mappings').update(mapping).eq('id',existing.data.id):await db.from('financial_account_mappings').insert({...mapping,created_by:user.id});if(saved.error)throw saved.error;
    }
    const {data:lines,error}=await db.from('financial_report_lines').select('*').eq('report_id',activeFinancialReport.id);if(error)throw error;activeFinancialLines=lines||[];renderFinancialReviewSummary(activeFinancialReport,activeFinancialLines);$('financialReviewMsg').textContent='Mappings saved. These account-name rules can be reused for future branch uploads.';
  }catch(err){$('financialReviewMsg').textContent='Could not save mappings: '+(err.message||err);}
}
async function approveFinancialReport(){
  if(!activeFinancialReport||!financialAllowed()||activeFinancialReport.status==='approved')return;
  if(!confirm('Approve this branch financial statement? Approved reports will be locked for editing.'))return;
  try{
    const {data:lines,error:lineError}=await db.from('financial_report_lines').select('mapped_category,expense_behaviour').eq('report_id',activeFinancialReport.id);if(lineError)throw lineError;
    if((lines||[]).some(l=>l.mapped_category==='Unmapped / review required'))throw new Error('Please map all accounts before approval.');
    const {error}=await db.from('financial_reports').update({status:'approved',approved_by:user.id,approved_at:new Date().toISOString()}).eq('id',activeFinancialReport.id).eq('status','review');if(error)throw error;
    $('financialReviewMsg').textContent='Financial report approved.';await loadFinancialReports();await openFinancialReview(activeFinancialReport.id);
  }catch(err){$('financialReviewMsg').textContent='Approval failed: '+(err.message||err);}
}


// Employee complaint desk. Database permissions and workflow are enforced by the migration RPCs/RLS.
let complaintCache=[];
const complaintManager=()=>['admin','management'].includes(String(profile?.role||'').toLowerCase());
const complaintEmployee=()=>String(profile?.role||'').toLowerCase()==='employee';
function complaintAge(createdAt){const mins=Math.max(0,Math.floor((Date.now()-new Date(createdAt).getTime())/60000));const d=Math.floor(mins/1440),h=Math.floor((mins%1440)/60);return d?`${d}d ${h}h`:h?`${h}h ${mins%60}m`:`${mins}m`;}
async function loadComplaints(){
 if(!user||!db)return;
 const branchSel=$('complaintBranch'),filter=$('complaintBranchFilter');
 const myBranchId=Number(profile?.branch_id||0);
 const allowedBranches=(branches||[]).filter(b=>complaintManager()||Number(b.id)===myBranchId);
 // Rebuild the branch select so stale/empty options cannot block branch-staff submission.
 if(branchSel){
  if(complaintManager()){
   branchSel.innerHTML='<option value="">Select branch</option>'+allowedBranches.map(b=>`<option value="${b.id}">${esc(b.branch_name||b.name)}</option>`).join('');
   branchSel.disabled=false;
  }else{
   const ownBranch=(branches||[]).find(b=>Number(b.id)===myBranchId);
   const ownBranchLabel=ownBranch?.name||profile?.branch_name||`Your assigned branch (ID ${myBranchId})`;
   branchSel.innerHTML=myBranchId?`<option value="${myBranchId}">${esc(ownBranchLabel)}</option>`:'<option value="">Branch not assigned to this login</option>';
   branchSel.value=myBranchId?String(myBranchId):'';
   branchSel.disabled=true;
  }
 }
 if(filter&&filter.options.length<=1)filter.innerHTML='<option value="all">All permitted branches</option>'+allowedBranches.map(b=>`<option value="${b.id}">${esc(b.branch_name||b.name)}</option>`).join('');
 show('complaintRegisterPanel',!complaintEmployee());
 try{
  let q=db.from('complaint_tickets').select('id,ticket_no,branch_id,registered_by,category,department,subject,description,priority,status,assigned_employee_id,assigned_to_user_id,assigned_at,started_at,submitted_for_review_at,resolution_note,created_at,updated_at') .order('created_at',{ascending:false}).limit(500);
  const {data,error}=await q;if(error)throw error;complaintCache=data||[];
  // Branch names are resolved locally to avoid relying on optional FK relationship metadata.
  renderComplaints();
 }catch(err){$('complaintRows').innerHTML=`<tr><td colspan="9">Complaints could not load: ${esc(err.message||err)}. Apply the complaint database migration first.</td></tr>`;}
}
function renderComplaints(){
 const sf=$('complaintStatusFilter')?.value||'all',bf=$('complaintBranchFilter')?.value||'all';
 const rows=complaintCache.filter(t=>(sf==='all'||t.status===sf)&&(bf==='all'||String(t.branch_id)===bf));
 const counts={pending:0,in_progress:0,verification:0,resolved:0};complaintCache.forEach(t=>counts[t.status]=(counts[t.status]||0)+1);
 if($('complaintSummary'))$('complaintSummary').innerHTML=Object.entries(counts).map(([k,v])=>`<div class="stat"><span>${k.replace('_',' ')}</span><strong>${v}</strong></div>`).join('');
 const bmap=new Map((branches||[]).map(b=>[String(b.id),b.branch_name||b.name]));
 $('complaintRows').innerHTML=rows.map(t=>{const employee=(employeeRecords||[]).find(e=>Number(e.id)===Number(t.assigned_employee_id));return `<tr><td><strong>${esc(t.ticket_no||`#${t.id}`)}</strong></td><td>${new Date(t.created_at).toLocaleString('en-IN')}</td><td>${esc(bmap.get(String(t.branch_id))||'Branch')}</td><td><strong>${esc(t.subject)}</strong><small>${esc(t.category)} · ${esc(t.department)}</small></td><td><span class="complaint-priority ${esc(t.priority)}">${esc(t.priority)}</span></td><td>${esc(employee?.full_name|| (t.assigned_to_user_id?'Admin / Management':'Unassigned'))}</td><td>${esc(t.status.replace('_',' '))}</td><td>${complaintAge(t.created_at)}</td><td><button type="button" class="secondary" data-complaint-open="${t.id}">Open</button></td></tr>`}).join('')||'<tr><td colspan="9">No complaints found for this filter.</td></tr>';
}
const COMPLAINT_BUCKET='complaint-evidence';
const COMPLAINT_MAX_FILES=5;
const COMPLAINT_MAX_FILE_SIZE=10*1024*1024;
const COMPLAINT_ALLOWED_TYPES=new Set(['image/jpeg','image/png','application/pdf','application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document']);
const COMPLAINT_EXTENSION_TYPES={jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',pdf:'application/pdf',doc:'application/msword',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'};
function complaintFilesFrom(inputId){return Array.from($(inputId)?.files||[]);}
function validateComplaintFiles(files){
 if(files.length>COMPLAINT_MAX_FILES)throw new Error(`Attach up to ${COMPLAINT_MAX_FILES} files per submission.`);
 for(const f of files){
  const ext=(f.name.split('.').pop()||'').toLowerCase();
  if(f.size>COMPLAINT_MAX_FILE_SIZE)throw new Error(`${f.name}: maximum file size is 10 MB.`);
  if(!COMPLAINT_EXTENSION_TYPES[ext]||(f.type&&f.type!==COMPLAINT_EXTENSION_TYPES[ext]))throw new Error(`${f.name}: only JPG, PNG, PDF, DOC and DOCX files are allowed.`);
 }
}
async function uploadComplaintFiles(ticketId,files,attachmentType){
 if(!files.length)return 0;
 validateComplaintFiles(files);
 let uploaded=0;
 for(const file of files){
  const safeName=file.name.replace(/[^a-zA-Z0-9._-]/g,'_').slice(-120)||'attachment';
  const path=`${ticketId}/${user.id}/${crypto.randomUUID()}-${safeName}`;
  const contentType=file.type||COMPLAINT_EXTENSION_TYPES[(file.name.split('.').pop()||'').toLowerCase()];
  const {error:uploadError}=await db.storage.from(COMPLAINT_BUCKET).upload(path,file,{contentType,upsert:false});
  if(uploadError)throw uploadError;
  const {error:metaError}=await db.from('complaint_attachments').insert({ticket_id:ticketId,uploaded_by:user.id,storage_path:path,file_name:file.name,mime_type:contentType,attachment_type:attachmentType});
  if(metaError){await db.storage.from(COMPLAINT_BUCKET).remove([path]);throw metaError;}
  uploaded++;
 }
 return uploaded;
}
async function renderComplaintAttachments(ticketId){
 const {data,error}=await db.from('complaint_attachments').select('id,storage_path,file_name,mime_type,attachment_type,uploaded_by,created_at').eq('ticket_id',ticketId).order('created_at',{ascending:true});
 if(error)throw error;
 const rows=[];
 for(const a of (data||[])){
  const {data:signed,error:signedError}=await db.storage.from(COMPLAINT_BUCKET).createSignedUrl(a.storage_path,300);
  if(signedError){rows.push(`<li>${esc(a.file_name)} <small>(preview unavailable)</small></li>`);continue;}
  rows.push(`<li><a href="${esc(signed.signedUrl)}" target="_blank" rel="noopener noreferrer">${esc(a.file_name)}</a> <small>${esc(a.attachment_type)} · ${new Date(a.created_at).toLocaleString('en-IN')}</small></li>`);
 }
 return `<h4>Attachments (${rows.length})</h4><ul class="complaint-attachments">${rows.join('')||'<li>No files attached.</li>'}</ul>`;
}
async function createComplaint(e){
 e.preventDefault();
 const submit=$('complaintCreateForm')?.querySelector('[type="submit"]');
 if(submit)submit.disabled=true;
 try{
  if(!user?.id)throw new Error('Your session has expired. Please sign in again.');
  const files=complaintFilesFrom('complaintInitialFiles');validateComplaintFiles(files);
  const {data:currentProfile,error:profileError}=await db.from('profiles').select('user_id,role,branch_id,active').eq('user_id',user.id).maybeSingle();
  if(profileError)throw profileError;
  if(!currentProfile||currentProfile.active!==true)throw new Error('Your active portal profile could not be verified. Please sign in again.');
  const role=String(currentProfile.role||'').trim().toLowerCase();
  const isManager=['admin','management'].includes(role);
  const assignedBranchId=Number(currentProfile.branch_id||0);
  const selectedBranchId=Number($('complaintBranch')?.value||0);
  const branchId=isManager?selectedBranchId:assignedBranchId;
  if(!branchId)throw new Error(isManager?'Please select a branch.':'Your login has no assigned branch. Please ask Management to check your profile.');
  if(!isManager&&selectedBranchId&&selectedBranchId!==assignedBranchId)throw new Error('You can submit complaints only for your assigned branch.');
  const payload={branch_id:branchId,registered_by:user.id,category:$('complaintCategory').value,department:$('complaintDepartment').value,subject:$('complaintSubject').value.trim(),description:$('complaintDescription').value.trim(),priority:$('complaintPriority').value};
  const {data,error}=await db.from('complaint_tickets').insert(payload).select('id,ticket_no').single();
  if(error)throw error;
  let attachmentMessage='';
  if(files.length){try{const n=await uploadComplaintFiles(data.id,files,'initial');attachmentMessage=` · ${n} attachment${n===1?'':'s'} uploaded`;}catch(uploadError){attachmentMessage=` · complaint saved, but attachment upload failed: ${uploadError.message||uploadError}`;}}
  $('complaintCreateForm').reset();
  if(!isManager){const ownBranch=(branches||[]).find(b=>Number(b.id)===assignedBranchId);const label=ownBranch?.branch_name||ownBranch?.name||`Assigned branch (ID ${assignedBranchId})`;$('complaintBranch').innerHTML=`<option value="${assignedBranchId}">${esc(label)}</option>`;$('complaintBranch').value=String(assignedBranchId);$('complaintBranch').disabled=true;}
  msg('complaintCreateMsg',`Complaint submitted${data?.ticket_no?' · '+data.ticket_no:''}${attachmentMessage}.`,true);
  await loadComplaints();
 }catch(err){msg('complaintCreateMsg',err.message||'Could not submit complaint.');}
 finally{if(submit)submit.disabled=false;}
}
async function handleComplaintAction(e){
 const open=e.target.closest('[data-complaint-open]');if(open){openComplaint(Number(open.dataset.complaintOpen));return;}
 const btn=e.target.closest('[data-complaint-action]');if(!btn)return;
 const id=Number(btn.dataset.ticket),action=btn.dataset.complaintAction;
 try{
  if(action==='start'){const {error}=await db.rpc('complaint_start',{p_ticket_id:id});if(error)throw error;}
  if(action==='verify'||action==='return'){const note=$('complaintVerifyNote')?.value||'';const {error}=await db.rpc('complaint_verify',{p_ticket_id:id,p_approve:action==='verify',p_note:note});if(error)throw error;}
  if(action==='assign'){const emp=Number($('complaintAssignEmployee')?.value||0);const {error}=await db.rpc('complaint_assign',{p_ticket_id:id,p_employee_id:emp||null,p_user_id:null,p_note:$('complaintAssignNote')?.value||null});if(error)throw error;}
  if(action==='resolution'){
   const note=$('complaintResolutionNote')?.value||'',files=complaintFilesFrom('complaintResolutionFiles');validateComplaintFiles(files);
   const {error}=await db.rpc('complaint_submit_resolution',{p_ticket_id:id,p_resolution:note});if(error)throw error;
   if(files.length)await uploadComplaintFiles(id,files,'resolution');
  }
  if(action==='note'){
   const note=$('complaintProgressNote')?.value||'',files=complaintFilesFrom('complaintProgressFiles');validateComplaintFiles(files);
   const {error}=await db.rpc('complaint_add_note',{p_ticket_id:id,p_note:note});if(error)throw error;
   if(files.length)await uploadComplaintFiles(id,files,'progress');
  }
  if(action==='reassign'){const emp=Number($('complaintReassignEmployee')?.value||0),reason=$('complaintReassignReason')?.value||'';const {error}=await db.rpc('complaint_reassign',{p_ticket_id:id,p_to_employee_id:emp||null,p_to_user_id:null,p_reason:reason});if(error)throw error;}
  $('complaintActionPanel')?.classList.add('hidden');msg('complaintActionMsg','Complaint updated.',true);await loadComplaints();
 }catch(err){msg('complaintActionMsg',err.message||'Action failed.');}
}
async function openComplaint(id){
 const t=complaintCache.find(x=>x.id===id);if(!t)return;
 const {data:events,error}=await db.from('complaint_events').select('event_type,note,reason,created_at,actor_user_id,actor_name,actor_role,from_employee_name,to_employee_name,from_user_name,to_user_name').eq('ticket_id',id).order('created_at');
 if(error){msg('complaintActionMsg',error.message);return;}
 const {data:emps}=await db.from('employee_directory').select('id,full_name,branch_id').eq('active',true).order('full_name');
 let html=`<p><strong>${esc(t.ticket_no)}</strong> · ${esc(t.status)} · ${esc(t.priority)}</p><p>${esc(t.description)}</p><h4>Activity history</h4><ol class="complaint-history">${(events||[]).map(x=>{const actor=[x.actor_name||'User',x.actor_role].filter(Boolean).join(' · ');const assignment=[x.from_employee_name&&`From: ${x.from_employee_name}`,x.to_employee_name&&`To: ${x.to_employee_name}`,x.from_user_name&&`From: ${x.from_user_name}`,x.to_user_name&&`To: ${x.to_user_name}`].filter(Boolean).join(' → ');return `<li><strong>${esc(x.event_type.replaceAll('_',' '))}</strong><small>${new Date(x.created_at).toLocaleString('en-IN')}</small><p class="complaint-history-actor">By: <b>${esc(actor)}</b></p>${assignment?`<p class="complaint-history-assignment">${esc(assignment)}</p>`:''}${(x.note||x.reason)?`<p>${esc(x.note||x.reason)}</p>`:''}</li>`;}).join('')||'<li>No activity yet.</li>'}</ol>`;
 try{html+=await renderComplaintAttachments(id);}catch(err){html+='<p class="msg">Attachments could not be loaded. Check the complaint storage setup.</p>';}
 const mgr=complaintManager(),isAssignee=complaintEmployee()||t.assigned_employee_id!=null;
 if(mgr){html+=`<h4>Assign complaint</h4><select id="complaintAssignEmployee"><option value="">Choose employee</option>${(emps||[]).map(x=>`<option value="${x.id}">${esc(x.full_name)} · ${esc((branches||[]).find(b=>Number(b.id)===Number(x.branch_id))?.name||'')}</option>`).join('')}</select><input id="complaintAssignNote" placeholder="Assignment note (optional)"><button type="button" data-complaint-action="assign" data-ticket="${id}">Assign</button>`;if(t.status==='verification')html+=`<h4>Verify resolution</h4><textarea id="complaintVerifyNote" placeholder="Verification note / reason if returned"></textarea><button type="button" data-complaint-action="verify" data-ticket="${id}">Approve &amp; close</button><button type="button" class="secondary" data-complaint-action="return" data-ticket="${id}">Return for further work</button>`;}
 if(!mgr&&isAssignee&&t.status!=='resolved'){
  if(t.status==='pending')html+=`<button type="button" data-complaint-action="start" data-ticket="${id}">Start work</button>`;
  if(t.status==='in_progress')html+=`<label for="complaintProgressNote">Progress update</label><textarea id="complaintProgressNote" placeholder="Progress update"></textarea><label for="complaintProgressFiles">Attach progress files</label><input id="complaintProgressFiles" type="file" multiple accept=".jpg,.jpeg,.png,.pdf,.doc,.docx,image/jpeg,image/png,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"><small>Up to 5 files, 10 MB each. JPG, PNG, PDF, DOC or DOCX.</small><button type="button" data-complaint-action="note" data-ticket="${id}">Add progress update</button><label for="complaintResolutionNote">Resolution details</label><textarea id="complaintResolutionNote" placeholder="Resolution details and completion proof reference"></textarea><label for="complaintResolutionFiles">Attach completion proof</label><input id="complaintResolutionFiles" type="file" multiple accept=".jpg,.jpeg,.png,.pdf,.doc,.docx,image/jpeg,image/png,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"><small>Up to 5 files, 10 MB each.</small><button type="button" data-complaint-action="resolution" data-ticket="${id}">Submit for verification</button>`;
  html+=`<h4>Reassign with reason</h4><select id="complaintReassignEmployee"><option value="">Choose another employee</option>${(emps||[]).filter(x=>x.id!==t.assigned_employee_id).map(x=>`<option value="${x.id}">${esc(x.full_name)}</option>`).join('')}</select><textarea id="complaintReassignReason" placeholder="Mandatory reason"></textarea><button type="button" class="secondary" data-complaint-action="reassign" data-ticket="${id}">Reassign</button>`;
 }
 $('complaintActionTitle').textContent=`${t.ticket_no} · ${t.subject}`;$('complaintActionBody').innerHTML=html;$('complaintActionPanel').classList.remove('hidden');
}


// Instrument register and downtime workflow
let instrumentCache=[], instrumentIssueCache=[];
const instrumentManager=()=>['admin','management','technical_head'].includes(String(profile?.role||'').toLowerCase());
const instrumentBranchForUser=()=>String(profile?.role||'').toLowerCase()==='branch_staff'?Number(profile.branch_id):null;
function instrumentMessage(text,ok=false){const el=$('instrumentMessage');if(el){el.textContent=text;el.style.color=ok?'#16764a':'#a21d37';}}
function instrumentBranchName(id){return branches.find(b=>Number(b.id)===Number(id))?.branch_name||'—';}
async function loadInstrumentModule(){
 if(!db||!profile)return;
 try{
  const manager=instrumentManager(), own=instrumentBranchForUser();
  if($('instrumentIssueStart')&&!$('instrumentIssueStart').value)$('instrumentIssueStart').value=new Date(Date.now()-new Date().getTimezoneOffset()*60000).toISOString().slice(0,16);
  $('instrumentRegisterPanel')?.classList.toggle('hidden',!manager);
  $('instrumentRegisterForm')?.querySelectorAll('input,select,button').forEach(x=>x.disabled=!manager);
  const visible=own?branches.filter(b=>Number(b.id)===own):branches;
  const fill=(id,rows,allLabel)=>{const el=$(id);if(!el)return;const old=el.value;el.innerHTML=(allLabel?`<option value="ALL">${allLabel}</option>`:'')+rows.map(b=>`<option value="${b.id}">${esc(b.network+' · '+b.branch_name)}</option>`).join('');if([...el.options].some(o=>o.value===old))el.value=old;};
  fill('instrumentBranchFilter',visible,'All branches');fill('instrumentRegBranch',branches);fill('instrumentIssueAsset',instrumentCache.filter(x=>!own||Number(x.branch_id)===own).map(x=>({id:x.id,network:'',branch_name:`${instrumentBranchName(x.branch_id)} · ${x.instrument_name}`})));
  let q=db.from('lab_instruments').select('id,branch_id,instrument_name,manufacturer,model,serial_number,installed_on,tests_supported,status,active,created_at').eq('active',true).order('instrument_name');if(own)q=q.eq('branch_id',own);else if($('instrumentBranchFilter')?.value&&$('instrumentBranchFilter').value!=='ALL')q=q.eq('branch_id',Number($('instrumentBranchFilter').value));
  const {data:assets,error}=await q;if(error)throw error;instrumentCache=assets||[];
  const assetSelect=$('instrumentIssueAsset');if(assetSelect){const previous=assetSelect.value;assetSelect.innerHTML='<option value="">Select instrument</option>'+instrumentCache.map(x=>`<option value="${x.id}">${esc(instrumentBranchName(x.branch_id)+' · '+x.instrument_name)}</option>`).join('');if(instrumentCache.some(x=>String(x.id)===previous))assetSelect.value=previous;}
  let iq=db.from('lab_instrument_events').select('id,instrument_id,branch_id,event_type,reported_at,issue_description,affected_tests,status,assigned_to,service_notes,resolved_at,created_by').order('reported_at',{ascending:false}).limit(500);if(own)iq=iq.eq('branch_id',own);else if($('instrumentBranchFilter')?.value&&$('instrumentBranchFilter').value!=='ALL')iq=iq.eq('branch_id',Number($('instrumentBranchFilter').value));
  const {data:issues,error:ie}=await iq;if(ie)throw ie;instrumentIssueCache=issues||[];
  const open=instrumentIssueCache.filter(x=>!['resolved','cancelled'].includes(x.status));const down=new Set(open.map(x=>Number(x.instrument_id)));
  $('instrumentKpis').innerHTML=[['Registered instruments',instrumentCache.length],['Operational',instrumentCache.filter(x=>x.status==='operational'&&!down.has(Number(x.id))).length],['Open breakdowns',open.filter(x=>x.event_type==='breakdown').length],['Under service',open.filter(x=>['assigned','in_progress'].includes(x.status)).length]].map(([a,b])=>`<article><small>${a}</small><strong>${b}</strong></article>`).join('');
  const search=String($('instrumentSearch')?.value||'').toLowerCase(),status=$('instrumentStatusFilter')?.value||'ALL';const filtered=instrumentCache.filter(x=>(status==='ALL'||x.status===status)&&(!search||[x.instrument_name,x.model,x.serial_number,instrumentBranchName(x.branch_id)].join(' ').toLowerCase().includes(search)));
  $('instrumentRows').innerHTML=filtered.map(x=>`<tr><td>${esc(instrumentBranchName(x.branch_id))}</td><td><strong>${esc(x.instrument_name)}</strong><small>${esc(x.manufacturer||'')}</small></td><td>${esc(x.model||'—')}<small>${esc(x.serial_number||'')}</small></td><td>${esc(x.tests_supported||'—')}</td><td><span class="instrument-status ${esc(x.status)}">${esc(x.status)}</span></td><td>${instrumentManager()?`<button type="button" class="secondary" data-instrument-status="${x.id}" data-next-status="${x.status==='operational'?'maintenance':'operational'}">${x.status==='operational'?'Mark maintenance':'Mark operational'}</button>`:'—'}</td></tr>`).join('')||'<tr><td colspan="6">No instruments registered for this filter.</td></tr>';
  $('instrumentIssueRows').innerHTML=instrumentIssueCache.map(x=>{const a=instrumentCache.find(y=>Number(y.id)===Number(x.instrument_id));const age=Math.max(0,(Date.now()-new Date(x.reported_at).getTime())/60000);const actions=instrumentManager()&&!['resolved','cancelled'].includes(x.status)?`<button type="button" data-instrument-action="assign" data-event="${x.id}">Assign</button> <button type="button" data-instrument-action="progress" data-event="${x.id}">In progress</button> <button type="button" data-instrument-action="resolve" data-event="${x.id}">Resolve</button>`:esc(x.status.replaceAll('_',' '));return `<tr><td>${new Date(x.reported_at).toLocaleString('en-IN')}</td><td><strong>${esc(instrumentBranchName(x.branch_id))}</strong><small>${esc(a?.instrument_name||'Instrument')}</small></td><td>${esc(x.event_type.replaceAll('_',' '))}<small>${esc(x.issue_description)}</small></td><td>${esc(x.affected_tests||'—')}</td><td>${techopsFmtDuration(age)}</td><td>${esc(x.status.replaceAll('_',' '))}<div class="instrument-actions">${actions}</div></td></tr>`;}).join('')||'<tr><td colspan="6">No instrument issues reported.</td></tr>';
 }catch(e){instrumentMessage(e.message||'Could not load instrument management data.');}
}
$('instrumentRegisterForm')?.addEventListener('submit',async e=>{e.preventDefault();if(!instrumentManager())return;try{const payload={branch_id:Number($('instrumentRegBranch').value),instrument_name:$('instrumentRegName').value.trim(),manufacturer:$('instrumentRegMaker').value.trim()||null,model:$('instrumentRegModel').value.trim()||null,serial_number:$('instrumentRegSerial').value.trim()||null,installed_on:$('instrumentRegDate').value||null,tests_supported:$('instrumentRegTests').value.trim()||null,created_by:user.id};const {error}=await db.from('lab_instruments').insert(payload);if(error)throw error;e.target.reset();instrumentMessage('Instrument registered successfully.',true);await loadInstrumentModule();}catch(err){instrumentMessage(err.message||'Instrument registration failed.');}});
$('instrumentIssueForm')?.addEventListener('submit',async e=>{e.preventDefault();try{const id=Number($('instrumentIssueAsset').value),asset=instrumentCache.find(x=>Number(x.id)===id);if(!asset)throw new Error('Select a registered instrument.');const payload={instrument_id:id,branch_id:asset.branch_id,event_type:$('instrumentIssueType').value,reported_at:new Date($('instrumentIssueStart').value).toISOString(),affected_tests:$('instrumentIssueTests').value.trim()||null,issue_description:$('instrumentIssueNotes').value.trim(),created_by:user.id,status:'reported'};const {error}=await db.from('lab_instrument_events').insert(payload);if(error)throw error;if(payload.event_type==='breakdown'){const {error:statusError}=await db.from('lab_instruments').update({status:'downtime'}).eq('id',id);if(statusError)throw statusError;}e.target.reset();$('instrumentIssueStart').value=new Date(Date.now()-new Date().getTimezoneOffset()*60000).toISOString().slice(0,16);instrumentMessage('Instrument issue reported. Safeer / Management can now follow up.',true);await loadInstrumentModule();}catch(err){instrumentMessage(err.message||'Could not submit instrument issue.');}});
$('instrumentRefresh')?.addEventListener('click',()=>void loadInstrumentModule());$('instrumentBranchFilter')?.addEventListener('change',()=>void loadInstrumentModule());$('instrumentStatusFilter')?.addEventListener('change',()=>void loadInstrumentModule());$('instrumentSearch')?.addEventListener('input',()=>void loadInstrumentModule());
$('instrumentRows')?.addEventListener('click',async e=>{const b=e.target.closest('[data-instrument-status]');if(!b||!instrumentManager())return;const {error}=await db.from('lab_instruments').update({status:b.dataset.nextStatus}).eq('id',Number(b.dataset.instrumentStatus));if(error)instrumentMessage(error.message);else{instrumentMessage('Instrument status updated.',true);await loadInstrumentModule();}});
$('instrumentIssueRows')?.addEventListener('click',async e=>{const b=e.target.closest('[data-instrument-action]');if(!b||!instrumentManager())return;const id=Number(b.dataset.event),action=b.dataset.instrumentAction;let status=action==='assign'?'assigned':action==='progress'?'in_progress':'resolved';let patch={status};if(action==='assign'){const who=prompt('Assigned engineer / service provider name:');if(!who)return;patch.assigned_to=who;}if(action==='resolve'){const note=prompt('Enter service resolution / action taken:');if(!note)return;patch.service_notes=note;patch.resolved_at=new Date().toISOString();}const {error}=await db.from('lab_instrument_events').update(patch).eq('id',id);if(error)instrumentMessage(error.message);else{if(action==='resolve'){const asset=instrumentCache.find(x=>Number(x.id)===Number(instrumentIssueCache.find(v=>Number(v.id)===id)?.instrument_id));if(asset){const remaining=instrumentIssueCache.some(v=>Number(v.instrument_id)===Number(asset.id)&&Number(v.id)!==id&&!['resolved','cancelled'].includes(v.status));if(!remaining)await db.from('lab_instruments').update({status:'operational'}).eq('id',asset.id);}}instrumentMessage('Service status updated.',true);await loadInstrumentModule();}});


/* Phase 1.9B-5: primary server-side B2B worklist; legacy remains as labeled fallback. */
(function(){
'use strict';
const hostId='unomedRpcPreview193', pageSize=25;
let offset=0, sequence=0, loading=false;
const escRpc=v=>String(v??'—').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const num=v=>Number(v||0).toLocaleString('en-IN');
const fields=[['Open samples','open_samples'],['Open overdue','open_overdue'],['Lab overdue','open_lab_overdue'],['Transit overdue','open_transit_overdue'],['SLA unknown (any)','open_sla_unknown_any'],['Fully evaluated','open_fully_evaluated']];
function mount(){
 const parent=document.getElementById('techopsTatPanel');
 if(!parent||document.getElementById(hostId))return;
 const wrap=document.createElement('section');wrap.id=hostId;
 wrap.style.cssText='border:1px solid #94a3b8;border-radius:12px;padding:14px;margin:12px 0;display:grid;gap:10px';
 wrap.innerHTML=`<strong>Primary B2B worklist — Server-side</strong>
 <small>Primary worklist for authorized B2B records. Select Load to refresh. The legacy dashboard remains available below as a fallback; its counts may differ and must not be combined with these KPIs.</small>
 <div style="display:flex;flex-wrap:wrap;gap:8px">
 <select data-rpc="centre" aria-label="Processing centre"><option value="">All authorized centres</option><option value="1">Kannur</option><option value="2">Payyanur</option><option value="3">Cherupuzha</option></select>
 <select data-rpc="filter" aria-label="Worklist filter"><option value="open">Open</option><option value="overdue">Overdue</option><option value="sla_unknown">SLA unknown</option><option value="received">Received</option><option value="processing">Processing</option><option value="completed">Completed</option><option value="dispatched">Dispatched</option><option value="all">All accepted</option></select>
 <input data-rpc="search" aria-label="Search request or patient" placeholder="Request no. or patient" maxlength="100" style="min-width:150px">
 <button type="button" data-rpc="load">Load / apply</button><button type="button" data-rpc="refresh">Refresh KPIs + list</button><button type="button" data-rpc="legacy">Load legacy B2B fallback</button></div>
 <div style="display:flex;flex-wrap:wrap;gap:8px"><button type="button" data-rpc="validate">Validate summary candidate (temporary)</button><span data-rpc="validation" role="status" aria-live="polite"></span></div>
 <div data-rpc="message" role="status" aria-live="polite">Not loaded. Use your normal authenticated login, then select Load.</div>
 <div data-rpc="kpis" style="display:flex;flex-wrap:wrap;gap:12px"></div>
 <div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse"><thead><tr><th>Request</th><th>Patient</th><th>Centre</th><th>Stage</th><th>Tests</th><th>Lab SLA</th><th>Transit SLA</th></tr></thead><tbody data-rpc="rows"></tbody></table></div>
 <div style="display:flex;align-items:center;gap:10px"><button type="button" data-rpc="prev">Previous</button><span data-rpc="pager"></span><button type="button" data-rpc="next">Next</button></div>`;
 parent.prepend(wrap);
 // Label legacy metrics explicitly without removing their loaders or controls.
 const legacyKpis=document.getElementById('techopsKpis');
 if(legacyKpis&&!document.getElementById('unomedLegacyKpiNotice195')){
   const note=document.createElement('p');
   note.id='unomedLegacyKpiNotice195';
   note.setAttribute('role','note');
   note.style.cssText='font-size:.85rem;color:#64748b;margin:8px 0';
   note.textContent='Legacy dashboard KPIs below — fallback / comparison only. Not automatically refreshed by routine Technical Operations or B2C report loading; use Load legacy B2B fallback or the legacy Refresh control. Values may be stale and must not be combined with primary KPIs.';
   legacyKpis.before(note);
 }
 const el=k=>wrap.querySelector('[data-rpc="'+k+'"]');
 const centre=()=>{const v=el('centre').value;return v===''?null:Number(v)};
 const msg=(v)=>{el('message').textContent=v};
 let summaryCache=null;
 function clearRows(){el('rows').replaceChildren();el('pager').textContent='';el('prev').disabled=true;el('next').disabled=true;}
 function clear(){el('kpis').replaceChildren();clearRows();}
 function showSummary(s){el('kpis').innerHTML=fields.map(([label,key])=>`<div style="min-width:105px"><small>${escRpc(label)}</small><div style="font-size:20px;font-weight:600">${num(s[key])}</div></div>`).join('');}
 async function load({forceSummary=false}={}){
  if(loading)return;
  const current=++sequence, c=centre(), filter=el('filter').value, q=el('search').value.trim()||null;
  const needSummary=forceSummary||!summaryCache||summaryCache.centre!==c||summaryCache.profile!==profile;
  loading=true;for(const k of ['load','refresh','centre','filter','search','prev','next'])el(k).disabled=true;
  if(needSummary){summaryCache=null;clear();}else clearRows();
  msg(needSummary?'Loading authenticated server data…':'Loading worklist; retaining last verified KPI snapshot…');
  try{
   if(typeof db==='undefined'||!db||typeof profile==='undefined'||!profile)throw Error('Please sign in and open Technical Operations.');
   const pagePromise=db.rpc('unomed_techops_page_v2',{p_centre_id:c,p_filter:filter,p_search:q,p_limit:pageSize,p_offset:offset});
   const [summary,page]=needSummary?await Promise.all([db.rpc('unomed_techops_summary_v2',{p_centre_id:c}),pagePromise]):[null,await pagePromise];
   if(current!==sequence)return;
   if(summary?.error)throw Error(summary.error.message);
   if(page.error)throw Error(page.error.message);
   const s=needSummary?summary.data:summaryCache.data,p=page.data;
   if(!s||typeof s!=='object'||s.scope!=='caller_rls'||!p||typeof p!=='object'||p.error||!Array.isArray(p.rows)||!Number.isInteger(Number(p.total)))throw Error(p?.error||'Unexpected RPC response; check installed v2 contract.');
   if(!s.checked_at||!Number.isFinite(Date.parse(s.checked_at)))throw Error('Missing or invalid summary timestamp.');
   if(needSummary){summaryCache={centre:c,profile,data:s};showSummary(s);}
   const status=v=>v===true?'Overdue':v===false?'Not overdue':'Unknown';
   el('rows').innerHTML=p.rows.map(r=>`<tr><td>${escRpc(r.request_no)}</td><td>${escRpc(r.patient_name)}</td><td>${escRpc(r.processing_centre_id)}</td><td>${escRpc(r.stage)}</td><td>${escRpc(Array.isArray(r.test_names)?r.test_names.join(', '):null)}</td><td>${status(r.lab_late)}</td><td>${status(r.transit_late)}</td></tr>`).join('')||'<tr><td colspan="7">No matching authorized records.</td></tr>';
   const total=Number(p.total);el('pager').textContent=total?`${offset+1}–${offset+p.rows.length} of ${total}`:'0 of 0';
   el('prev').disabled=offset===0;el('next').disabled=offset+p.rows.length>=total;
   msg(`Loaded · server timestamp ${new Date(s.checked_at).toLocaleString('en-IN')} · KPIs cover authorized accepted samples; list uses selected filter/search. Unknown is not on-time.`);
  }catch(e){if(needSummary){summaryCache=null;clear();}else clearRows();msg('Server dashboard unavailable: '+(e?.message||String(e))+(summaryCache?' — KPIs remain the last verified snapshot; use Load to refresh.':'')+' — legacy dashboard remains available.');}
  finally{loading=false;for(const k of ['load','refresh','centre','filter','search'])el(k).disabled=false;}
 }
 el('validate').addEventListener('click',async()=>{
  const out=el('validation'), btn=el('validate');
  if(loading||btn.disabled)return;
  if(typeof db==='undefined'||!db||typeof profile==='undefined'||!profile){out.textContent='Please sign in first.';return;}
  const startedProfile=profile;
  const scopes=[['All centres',null],['Kannur',1],['Payyanur',2],['Cherupuzha',3]];
  const lines=[];btn.disabled=true;out.textContent='Comparing production and candidate summaries…';
  try{
   for(const [name,id] of scopes){
    const {data,error}=await db.rpc('unomed_techops_summary_compare_19d7',{p_centre_id:id});
    if(profile!==startedProfile){out.textContent='Login changed; results discarded.';return;}
    if(error){lines.push(name+': ERROR — '+(error.message||'Request failed'));continue;}
    const differences=data?.differences;
    const pass=data?.result==='PASS'&&Array.isArray(differences)&&differences.length===0&&data?.centre_id===id;
    const details=Array.isArray(differences)?differences.map(x=>String(x.metric??'unknown metric')).join(', '):'';
    lines.push(name+': '+(pass?'PASS':data?.result==='DIFFERENT'?'DIFFERENT':'INCONCLUSIVE')+(details?' — '+details:''));
   }
   out.textContent=lines.join(' | ');
  }catch(e){out.textContent='Validation error: '+(e?.message||String(e));}
  finally{btn.disabled=false;}
 });
 el('load').addEventListener('click',()=>{offset=0;load();});
 el('refresh').addEventListener('click',()=>{offset=0;load({forceSummary:true});});
 el('legacy').addEventListener('click',async()=>{el('legacy').disabled=true;try{await loadTechnicalOperations({includeLegacy:true});const m=document.getElementById('techopsGlobalMessage');if(m?.textContent)msg('Legacy refresh reported: '+m.textContent);else msg('Legacy fallback requested. See the legacy tables below.');}catch(e){msg('Legacy refresh failed: '+(e?.message||String(e)));}finally{el('legacy').disabled=false;}});
 el('prev').addEventListener('click',()=>{if(!loading){offset=Math.max(0,offset-pageSize);load()}});
 el('next').addEventListener('click',()=>{if(!loading){offset+=pageSize;load()}});
 el('centre').addEventListener('change',()=>{offset=0;summaryCache=null;clear();msg('Centre changed. Select Load to refresh KPIs and worklist.');});
 for(const k of ['filter','search'])el(k).addEventListener(k==='search'?'input':'change',()=>{offset=0;clearRows();msg('List criteria changed. Select Load to apply; KPIs refresh only on manual refresh or centre change.');});
 clear();
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mount);else mount();
document.addEventListener('click',e=>{if(e.target.closest('[data-tech-tab]'))mount();});
})();
