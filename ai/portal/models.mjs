// Only models advertised by the authenticated Codex app-server can be selected.
export function selectModel(value,actor,models,hasImages=false) {
  if(value===undefined||value===null||value==='')return {};
  if(actor.role!=='admin')throw Error('Bare Administrator kan velge Codex-modell.');
  const model=models.find(m=>m.model===value);
  if(!model)throw Error('Modellen er ikke tilgjengelig. Last siden på nytt og velg fra listen.');
  if(hasImages&&!model.modalities.includes('image'))throw Error('Denne modellen støtter ikke bilder. Velg en annen modell.');
  return {model:model.model,...(model.effort?{effort:model.effort}:{})};
}
