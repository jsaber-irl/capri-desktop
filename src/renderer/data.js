'use strict';
const api = window.dataTools;
const status = document.getElementById('status');
const inventory = document.getElementById('inventory');
const exportChoices = [
  ['structured-memory','Mémoires structurées'], ['conversations','Conversations (contenu personnel)'],
  ['bond','Mémoire de lien'], ['reminders','Rappels'], ['preferences','Préférences (sans clés secrètes ni chemins privés)'],
];
let folder = '';
let structuredPolicy = null;
const retention = document.getElementById('retention');
const retentionScope = document.getElementById('retention-scope');
const retentionPreview = document.getElementById('retention-preview');
function retentionRequest() {
  const category = retentionScope.value;
  const value = retention.value;
  if (category && value === '') return { days: '', category };
  return { days: value === '' ? 0 : Number(value), category };
}
function syncRetention() {
  retention.querySelector('option[value=""]').disabled = !retentionScope.value;
  if (!structuredPolicy) return;
  if (!retentionScope.value) retention.value = String(structuredPolicy.retentionDays || 0);
  else {
    const value = structuredPolicy.retentionByCategory?.[retentionScope.value];
    retention.value = value === undefined || value === null ? '' : String(value);
  }
  retentionPreview.textContent = '';
}
retentionScope.addEventListener('change', syncRetention);
document.getElementById('preview-retention').addEventListener('click', async () => {
  const result = await api.previewRetention(retentionRequest());
  if (!result.ok) return say(result.error || 'Aperçu impossible.');
  const detail = Object.entries(result.byCategory || {}).map(([category, count]) => `${category} ${count}`).join(', ');
  retentionPreview.textContent = result.total
    ? `${result.total} entrée(s) seraient supprimées (${detail}). Rien n’a été supprimé.`
    : 'Aucune entrée ne serait supprimée avec cette politique.';
});
document.getElementById('save-retention').addEventListener('click', async () => {
  const request = retentionRequest();
  const preview = await api.previewRetention(request);
  if (!preview.ok) return say(preview.error || 'Aperçu impossible.');
  if (preview.total && !confirm(`${preview.total} entrée(s) mémoire seraient supprimées. Continuer ?`)) return;
  const result = await api.setRetention(request.days, request.category);
  say(result.ok ? `Politique enregistrée. ${result.expired} entrée(s) expirée(s), suppression vérifiée : ${result.verified ? 'oui' : 'non'}.` : result.error);
  refresh();
});
function say(message) { status.textContent = message; }
function formatBytes(value) {
  const bytes = Math.max(0, Number(value) || 0);
  return bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} Mo` : bytes >= 1024 ? `${Math.round(bytes / 1024)} Ko` : `${bytes} o`;
}
function checkbox(id, label, parent) {
  const wrap = document.createElement('label'); wrap.className='choice';
  const input = document.createElement('input'); input.type='checkbox'; input.value=id; input.checked=id==='structured-memory';
  wrap.append(input, document.createTextNode(` ${label}`)); parent.append(wrap); return input;
}
for (const [id,label] of exportChoices) checkbox(id,label,document.getElementById('export-choices'));
document.getElementById('export').addEventListener('click', async () => {
  const selected=[...document.querySelectorAll('#export-choices input:checked')].map((item)=>item.value);
  if (!selected.length) return say('Cochez au moins une catégorie.');
  if (!confirm(`Exporter vers un dossier choisi : ${selected.join(', ')} ? Ces informations ne seront envoyées à aucun fournisseur.`)) return;
  const result=await api.exportMarkdown(selected); say(result.ok ? `${result.count} fichier(s) créés dans ${result.destination}. Aucun fichier existant remplacé.` : result.canceled ? 'Export annulé.' : result.error);
});
const imports=document.getElementById('imports'); const importButton=document.getElementById('import');
document.getElementById('choose-vault').addEventListener('click', async () => {
  const result=await api.chooseVault(); if (!result.ok) return say(result.canceled?'Sélection annulée.':result.error);
  folder=result.folder; document.getElementById('vault-path').textContent=folder;
  imports.replaceChildren();
  if (!result.files.length) { imports.textContent='Aucun fichier Markdown au premier niveau de ce dossier.'; importButton.disabled=true; return; }
  for (const file of result.files) {
    const label=document.createElement('label'); label.className='file-row';
    const input=document.createElement('input'); input.type='checkbox'; input.value=file.name;
    const text=document.createElement('span'); text.textContent=`${file.name} · ${file.bytes} octets · ${new Date(file.modifiedAt).toLocaleString()}`;
    label.append(input,text); imports.append(label);
  }
  importButton.disabled=false; say(`${result.files.length} fichier(s) Markdown trouvés. Seuls les fichiers cochés seront lus.`);
});
importButton.addEventListener('click', async () => {
  const names=[...imports.querySelectorAll('input:checked')].map((item)=>item.value);
  if (!names.length) return say('Cochez au moins un fichier à importer.');
  if (!confirm(`Importer ${names.length} fichier(s) dans la mémoire structurée locale ? Le texte sera stocké dans Capri, sans appel IA.`)) return;
  const result=await api.importMarkdown(names); say(result.ok ? `${result.imported} entrée(s) importée(s), ${result.duplicates} doublon(s) ignoré(s), ${result.skipped} export(s) Capri d’autres catégories ignoré(s).` : `Import partiel : ${result.imported} entrée(s), erreurs : ${JSON.stringify(result.errors)}`); refresh();
});
async function refresh() {
  const result=await api.inventory(); if (!result.ok) return say(result.error||'Inventaire indisponible.');
  inventory.replaceChildren();
  document.getElementById('delete-categories').replaceChildren();
  for (const category of result.categories) {
    const row=document.createElement('article'); row.className='data-row';
    const title=document.createElement('strong'); title.textContent=`${category.label} · ${category.count}`;
    const details=document.createElement('div'); details.innerHTML='';
    const meta=document.createElement('p'); meta.className='meta';
    meta.textContent=`Source : ${category.source} · Créé/modifié : ${category.modifiedAt||'non renseigné'} · Stockage : ${category.storage} · Conservation : ${category.retention}`;
    details.append(meta);
    for(const entry of category.entries||[]) { const item=document.createElement('div');item.className='entry';const text=document.createElement('span');text.textContent=`${entry.role?`${entry.role} · `:''}${entry.content||entry.text||`${entry.createdAt||'Date non renseignée'} · ${entry.category||''}`}${Number(entry.bytes)>0?` · ${formatBytes(entry.bytes)}`:''}${entry.file?` · ${entry.file}`:''}`;item.append(text);const facts=document.createElement('p');facts.className='meta';facts.textContent=`Source : ${entry.source||category.source} · Création : ${entry.createdAt||'non renseignée'} · Modification : ${entry.updatedAt||'non renseignée'} · ${entry.expiresAt?`Échéance : ${entry.expiresAt} · `:''}Fonction : ${entry.component||category.label} · Conservation : ${entry.retention||category.retention}`;item.append(facts);if(['conversations','structured-memory','screen-memory','bond','reminders'].includes(category.id)&&entry.id!==undefined&&entry.id!=='claude-session'){const remove=document.createElement('button');remove.className='danger';remove.textContent='Supprimer';remove.addEventListener('click',async()=>{if(!confirm('Supprimer cette entrée locale ?'))return;const result=await api.deleteEntry(category.id,entry.id);say(result.verified?'Entrée supprimée et vérifiée.':result.error||'Suppression non vérifiée.');refresh();});item.append(remove);}details.append(item); }
    row.append(title,details);
    if(['conversations','structured-memory','screen-memory','bond','reminders','preferences'].includes(category.id)) { const del=document.createElement('button');del.className='danger';del.textContent='Effacer';del.addEventListener('click',async()=>{if(!confirm(`Effacer toute la catégorie « ${category.label} » ?`))return;const cleared=await api.clearCategory(category.id);say(cleared.verified?`Données ${category.id} supprimées et vérifiées.`:cleared.error||'Suppression non vérifiée.');refresh();});row.append(del); }
    inventory.append(row);
  }
  structuredPolicy = result.categories.find((item)=>item.id==='structured-memory') || null;
  syncRetention();
  refreshReceipts();
}
document.getElementById('purge').addEventListener('click',async()=>{
  if(!confirm('Purger tout le contenu local de Capri, y compris ses préférences, rappels, sons et composants téléchargés ? Capri redémarrera ensuite.'))return;
  const result=await api.purgeAll();say(result.ok&&result.verified?`Dossier local vidé et vérifié. Éléments supprimés : ${result.removed.join(', ')||'aucun'}. Limites : ${result.limitations.join(' ')} Capri redémarre…`:`Purge incomplète. Restants : ${result.remaining?.join(', ')||'inconnus'} · Erreurs : ${JSON.stringify(result.errors||[])}`);
  // The receipt outlives the restart: show it now, the export button stays usable.
  refreshReceipts();
});
// Her explicit screen memory: one picture per request. The button is the request; Main confirms it
// once more, names the folder and the retention, and captures nothing when that is refused.
const screenCopy = {
  fr: {
    title: 'Mémoire d’écran',
    help: 'Une capture n’est enregistrée que si vous la demandez ici : un seul écran, une seule image, dans un dossier local que vous pouvez vider. La vision périodique de Capri n’écrit jamais dans cette mémoire, et rien n’est envoyé à un fournisseur.',
    label: 'Nom de la capture (facultatif)',
    placeholder: 'Ex. : réglage du clavier',
    button: 'Capture d’écran dans la mémoire…',
    captured: (label, size, when) => `Capture « ${label} » enregistrée (${size}, ${when}). Elle est supprimable ci-dessous.`,
    canceled: 'Capture annulée : rien n’a été enregistré.',
    failed: (error) => `Capture impossible : ${error || 'inconnue'}. Rien n’a été enregistré.`,
  },
  en: {
    title: 'Screen memory',
    help: 'A capture is stored only when you ask for one here: one screen, one picture, in a local folder you can empty. Capri’s periodic vision never writes here, and nothing is sent to a provider.',
    label: 'Capture name (optional)',
    placeholder: 'e.g. keyboard settings',
    button: 'Capture the screen into memory…',
    captured: (label, size, when) => `Capture “${label}” stored (${size}, ${when}). You can delete it below.`,
    canceled: 'Capture canceled: nothing was stored.',
    failed: (error) => `Capture failed: ${error || 'unknown'}. Nothing was stored.`,
  },
  ru: {
    title: 'Память экрана',
    help: 'Снимок сохраняется только по вашему запросу здесь: один экран, одно изображение, в локальной папке, которую можно очистить. Периодическое зрение Capri сюда никогда не пишет, и ничего не отправляется провайдеру.',
    label: 'Название снимка (необязательно)',
    placeholder: 'Напр.: настройки клавиатуры',
    button: 'Снимок экрана в память…',
    captured: (label, size, when) => `Снимок «${label}» сохранён (${size}, ${when}). Его можно удалить ниже.`,
    canceled: 'Снимок отменён: ничего не сохранено.',
    failed: (error) => `Снимок не удался: ${error || 'неизвестно'}. Ничего не сохранено.`,
  },
};
const screenText = screenCopy[['fr', 'en', 'ru'].includes(document.documentElement.lang) ? document.documentElement.lang : 'fr'];
const screenStatus = document.getElementById('screen-status');
document.getElementById('screen-title').textContent = screenText.title;
document.getElementById('screen-help').textContent = screenText.help;
document.getElementById('screen-label-text').textContent = screenText.label;
document.getElementById('screen-label').placeholder = screenText.placeholder;
document.getElementById('capture-screen').textContent = screenText.button;
document.getElementById('capture-screen').addEventListener('click', async () => {
  const field = document.getElementById('screen-label');
  const result = await api.captureScreen(field.value.trim().slice(0, 80));
  if (result && result.ok) {
    field.value = '';
    screenStatus.textContent = screenText.captured(
      result.entry?.label || '',
      formatBytes(result.entry?.bytes || 0),
      result.entry?.createdAt ? new Date(result.entry.createdAt).toLocaleString() : '',
    );
    refresh();
    return;
  }
  screenStatus.textContent = result?.canceled ? screenText.canceled : screenText.failed(result?.error || '');
});
// A readable record of deletions: date, operation, scope, counts and the touched
// file names. Never the stored values, so the copy is safe to share.
const receiptCopy = {
  fr: {
    none: 'Aucune suppression enregistrée pour le moment.',
    summary: (when, operation, scope, counts, files) => `Dernière suppression : ${when} · ${operation} · ${scope}${counts ? ` · ${counts}` : ''}${files ? ` · ${files}` : ''}.`,
    operation: { 'purge-all': 'purge complète', 'clear-category': 'catégorie effacée', 'delete-entry': 'entrée supprimée', 'apply-retention': 'politique de conservation appliquée' },
    count: (value, key) => `${value} × ${key}`,
    files: (count) => `${count} fichier(s)`,
    scopeAll: 'dossier local',
    exportLabel: 'Exporter le reçu…',
    exported: (file) => `Reçu exporté vers ${file}. Aucun contenu n’y figure.`,
    canceled: 'Export du reçu annulé.',
    missing: 'Aucun reçu à exporter pour le moment.',
  },
  en: {
    none: 'No deletion recorded yet.',
    summary: (when, operation, scope, counts, files) => `Last deletion: ${when} · ${operation} · ${scope}${counts ? ` · ${counts}` : ''}${files ? ` · ${files}` : ''}.`,
    operation: { 'purge-all': 'full purge', 'clear-category': 'category cleared', 'delete-entry': 'entry deleted', 'apply-retention': 'retention policy applied' },
    count: (value, key) => `${value} × ${key}`,
    files: (count) => `${count} file(s)`,
    scopeAll: 'local folder',
    exportLabel: 'Export the receipt…',
    exported: (file) => `Receipt exported to ${file}. It holds no stored content.`,
    canceled: 'Receipt export canceled.',
    missing: 'No receipt to export yet.',
  },
  ru: {
    none: 'Удаления пока не записаны.',
    summary: (when, operation, scope, counts, files) => `Последнее удаление: ${when} · ${operation} · ${scope}${counts ? ` · ${counts}` : ''}${files ? ` · ${files}` : ''}.`,
    operation: { 'purge-all': 'полная очистка', 'clear-category': 'категория очищена', 'delete-entry': 'запись удалена', 'apply-retention': 'политика хранения применена' },
    count: (value, key) => `${value} × ${key}`,
    files: (count) => `${count} файл(ов)`,
    scopeAll: 'локальная папка',
    exportLabel: 'Экспорт квитанции…',
    exported: (file) => `Квитанция сохранена в ${file}. Содержимого в ней нет.`,
    canceled: 'Экспорт квитанции отменён.',
    missing: 'Пока нет квитанции для экспорта.',
  },
};
const receiptText = receiptCopy[['fr', 'en', 'ru'].includes(document.documentElement.lang) ? document.documentElement.lang : 'fr'];
const receiptSummary = document.getElementById('receipt-summary');
const exportReceiptButton = document.getElementById('export-receipt');
let lastReceipt = null;
function describeReceipt(receipt) {
  const when = new Date(receipt.at).toLocaleString();
  const counts = Object.entries(receipt.counts || {}).map(([key, value]) => receiptText.count(value, key)).join(', ');
  const files = Array.isArray(receipt.files) && receipt.files.length ? receiptText.files(receipt.files.length) : '';
  const scope = receipt.scope === '.' ? receiptText.scopeAll : receipt.scope;
  return receiptText.summary(when, receiptText.operation[receipt.operation] || receipt.operation, scope, counts, files);
}
async function refreshReceipts() {
  const result = await api.receipts(5);
  if (!result.ok) { receiptSummary.textContent = result.error || ''; exportReceiptButton.disabled = true; return; }
  [lastReceipt] = Array.isArray(result.receipts) ? result.receipts : [];
  exportReceiptButton.disabled = !lastReceipt;
  receiptSummary.textContent = lastReceipt ? describeReceipt(lastReceipt) : receiptText.none;
}
exportReceiptButton.textContent = receiptText.exportLabel;
exportReceiptButton.addEventListener('click', async () => {
  if (!lastReceipt) return say(receiptText.missing);
  const result = await api.exportReceipt(lastReceipt.id);
  say(result.ok ? receiptText.exported(result.file) : result.canceled ? receiptText.canceled : result.error);
});
refreshReceipts().catch(() => {});
refresh();
