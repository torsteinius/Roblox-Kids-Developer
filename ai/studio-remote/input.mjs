export function validInput(e){
  if(!e||typeof e!=='object')return false;
  if(e.type==='release')return true;
  if(e.type==='key')return /^(Key[A-Z]|Digit[0-9]|Space|Enter|Escape|Backspace|Tab|Arrow(Up|Down|Left|Right)|Shift(Left|Right)|Alt(Left|Right))$/.test(e.code)&&typeof e.down==='boolean'&&!e.meta&&!e.ctrl;
  if(e.type==='pointer')return ['move','down','up'].includes(e.action)&&[0,2].includes(e.button)&&[e.x,e.y].every(n=>typeof n==='number'&&Number.isFinite(n)&&n>=0&&n<=1);
  if(e.type==='wheel')return Number.isInteger(e.delta)&&Math.abs(e.delta)<=100;
  return false;
}
