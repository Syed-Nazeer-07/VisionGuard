import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { Ruler, X } from 'lucide-react';
import { createRoadCalibration, type RoadCalibration } from '../../pipeline/tracker/roadCalibration';
import type { Point } from '../../pipeline/types';
import '../../styles/road-calibration.css';

/** Snapshot is in memory only. Neither calibration nor video is uploaded. */
export function RoadCalibrationControl({ video, value, onChange, disabled = false }: {
  video: () => HTMLVideoElement | null; value: RoadCalibration | null;
  onChange: (value: RoadCalibration | null) => void; disabled?: boolean;
}) {
  const [open,setOpen]=useState(false),[points,setPoints]=useState<Point[]>([]);
  const [coordinate,setCoordinate]=useState({x:'',y:''});
  const [width,setWidth]=useState(''),[length,setLength]=useState(''),[error,setError]=useState('');
  const [image,setImage]=useState<{url:string;width:number;height:number}|null>(null);
  const dialog=useRef<HTMLDialogElement>(null);
  const canvas=useRef<HTMLCanvasElement>(null);
  function begin() {
    try {
      const v=video();
      if(!v || v.readyState<2 || !v.videoWidth || !v.videoHeight)throw new Error('Wait for a decoded frame.');
      const capture=document.createElement('canvas');
      capture.width=Math.min(960,v.videoWidth);capture.height=Math.round(v.videoHeight*capture.width/v.videoWidth);
      capture.getContext('2d')!.drawImage(v,0,0,capture.width,capture.height);
      setImage({url:capture.toDataURL('image/jpeg',.9),width:capture.width,height:capture.height});
      setPoints(value?.points ?? []);setCoordinate({x:'',y:''});setWidth(value ? String(value.widthMeters) : '');setLength(value ? String(value.lengthMeters) : '');setError('');setOpen(true);
    } catch(e) { setError(e instanceof Error?e.message:String(e)); }
  }
  useEffect(()=>{
    const node=dialog.current;
    if(open&&node&&!node.open)node.showModal();
    return()=>{if(node?.open)node.close();};
  },[open]);
  useEffect(()=>{
    if(!open||!image||!canvas.current)return;
    const target=canvas.current,ctx=target.getContext('2d');
    if(!ctx)return;
    let cancelled=false;
    const photo=new Image();
    photo.onload=()=>{
      if(cancelled)return;
      ctx.drawImage(photo,0,0,target.width,target.height);
      ctx.strokeStyle='#50edb1';ctx.fillStyle='#50edb1';ctx.lineWidth=3;
      ctx.beginPath();
      points.forEach((p,i)=>{ const x=p.x*target.width,y=p.y*target.height;i===0?ctx.moveTo(x,y):ctx.lineTo(x,y); });
      if(points.length===4)ctx.closePath();
      ctx.stroke();
      ctx.font='bold 16px system-ui';
      points.forEach((p,i)=>{const x=p.x*target.width,y=p.y*target.height;ctx.beginPath();ctx.arc(x,y,5,0,Math.PI*2);ctx.fill();ctx.fillText(String(i+1),x+8,y-8);});
    };
    photo.src=image.url;
    return()=>{cancelled=true;};
  },[open,image,points]);
  function click(event:MouseEvent<HTMLCanvasElement>) {
    if(points.length>=4)return;
    const r=event.currentTarget.getBoundingClientRect();
    setPoints(p=>[...p,{x:(event.clientX-r.left)/r.width,y:(event.clientY-r.top)/r.height}]);
  }
  function close(){setOpen(false);setImage(null);setError('');}
  function save(){
    if(!image)return;
    const calibration=createRoadCalibration(points,Number(width),Number(length),image.width/image.height);
    if(!calibration){setError('Use four ordered corners of a measurable road rectangle and valid distances.');return;}
    onChange(calibration);close();
  }
  return <div className="vg-road-calibration">
    <button type="button" className="vg-calibration-icon" disabled={disabled} onClick={begin}
      title="Speed calibration" aria-label="Speed calibration"><Ruler size={16} aria-hidden="true"/></button>
    {!open&&error&&<span role="alert">{error}</span>}
    {open&&image&&<dialog ref={dialog} className="vg-calibration-dialog" onCancel={event=>{event.preventDefault();close();}}>
      <header><h2>Calibrate road speed</h2><button type="button" aria-label="Close calibration" onClick={close}><X size={20}/></button></header>
      <p>Choose four corners of a fixed, flat road rectangle: across its far edge first, then its near edge in order. Enter the actual measured width and length in metres. Do not guess distances.</p>
      <canvas ref={canvas} width={image.width} height={image.height} onClick={click} aria-label="Road frame; click four ordered road corners"/>
      <details className="vg-calibration-manual"><summary>Enter corner coordinates instead</summary>
        <div className="vg-calibration-fields"><label>X position (%)<input type="number" min="0" max="100" step=".1" value={coordinate.x} onChange={e=>setCoordinate(old=>({...old,x:e.target.value}))}/></label>
        <label>Y position (%)<input type="number" min="0" max="100" step=".1" value={coordinate.y} onChange={e=>setCoordinate(old=>({...old,y:e.target.value}))}/></label>
        <button type="button" disabled={points.length>=4||!coordinate.x||!coordinate.y||![coordinate.x,coordinate.y].every(v=>Number(v)>=0&&Number(v)<=100)} onClick={()=>{setPoints(p=>[...p,{x:Number(coordinate.x)/100,y:Number(coordinate.y)/100}]);setCoordinate({x:'',y:''});}}>Add corner</button></div>
      </details>
      <div className="vg-calibration-fields"><strong>{points.length}/4 corners</strong><button type="button" onClick={()=>setPoints(p=>p.slice(0,-1))} disabled={!points.length}>Undo point</button>
        <label>Width (m)<input type="number" min="1" max="50" step=".1" value={width} onChange={e=>setWidth(e.target.value)}/></label>
        <label>Length (m)<input type="number" min="2" max="500" step=".1" value={length} onChange={e=>setLength(e.target.value)}/></label>
      </div>
      <p>Only vehicles within the selected road area receive calibrated estimates. Clear or recalibrate if the camera moves, zooms or the scene changes. Not an enforcement measurement.</p>
      {error&&<p role="alert">{error}</p>}
      <footer>{value&&<button type="button" onClick={()=>{onChange(null);close();}}>Clear calibration</button>}<button type="button" onClick={close}>Cancel</button><button type="button" className="vg-primary" onClick={save} disabled={points.length!==4||!width||!length}>Apply calibration</button></footer>
    </dialog>}
  </div>;
}
