import { MAX_SELECTED_VEHICLES } from './liveVehicles';
import type { BoundingBox } from '../types';
import { classGroup, getIOU } from '../tracker/matching';
export type DetailCrop = {x:number;y:number;width:number;height:number};

/** Overlapping full-resolution quadrants for still-frame inspection only. */
export function reviewCrops(width: number, height: number): DetailCrop[] {
  if (!(width >= 320 && height >= 180 && Number.isFinite(width + height))) return [];
  const w = Math.round(width * .58), h = Math.round(height * .58);
  return [0, height - h].flatMap(y => [0, width - w].map(x => ({x, y, width:w, height:h})));
}

/** Look more closely at a cluster of small vehicle candidates, not an
 * arbitrary fixed sky/road crop. A full-frame pass always remains primary. */
export function chooseTrafficDetail(boxes: readonly BoundingBox[],width:number,height:number):DetailCrop|null {
  if(!(width>=320&&height>=180))return null;
  const small=boxes.filter(b=>Math.max(b.w,b.h)<Math.max(width,height)*.075 &&
    b.prob>=.20 && b.x>=0&&b.x<=width&&b.y>=0&&b.y<=height);
  if(!small.length)return null;
  // Densest localized group, deterministic tie-break on total confidence.
  const cropWidth=Math.round(width*.52),cropHeight=Math.round(height*.52);
  let best:DetailCrop|null=null,bestScore=-Infinity;
  for(const anchor of small){
    const x=Math.round(Math.max(0,Math.min(width-cropWidth,anchor.x-cropWidth/2)));
    const y=Math.round(Math.max(0,Math.min(height-cropHeight,anchor.y-cropHeight/2)));
    const score=small.reduce((sum,b)=>sum+(b.x>x+8&&b.x<x+cropWidth-8&&b.y>y+8&&b.y<y+cropHeight-8?1+b.prob:0),0);
    if(score>bestScore){bestScore=score;best={x,y,width:cropWidth,height:cropHeight};}
  }
  return best;
}

/** Keep the global view; prefer well-localized detail only in confidently
 * matched boxes. Crop-border artifacts cannot seed new vehicles. */
export function fuseTrafficDetail(full:readonly BoundingBox[], detail:readonly BoundingBox[],crop:DetailCrop):BoundingBox[]{
  const result=[...full];
  const used=new Set<number>();
  for(const local of [...detail].sort((a,b)=>b.prob-a.prob)){
    if(local.x-local.w/2<3||local.y-local.h/2<3||local.x+local.w/2>crop.width-3||local.y+local.h/2>crop.height-3)continue;
    const box={...local,x:local.x+crop.x,y:local.y+crop.y};
    let found=-1,overlap=.40;
    for(let i=0;i<result.length;i++){
      if(used.has(i)||classGroup(result[i].classId)!==classGroup(box.classId))continue;
      const iou=getIOU(result[i],box);
      if(iou>overlap){overlap=iou;found=i;}
    }
    if(found>=0){
      used.add(found);
      // Prefer the higher resolution observation if equally or more confident.
      // Keep the better whole-vehicle box when the crop produced a fragment.
      if(box.prob>=Math.max(.43,result[found].prob-.04)) result[found]=box;
    } else if(box.prob>=.48 && !result.some(existing=>getIOU(existing,box)>.60)){
      // New detections must pass a stronger gate than track recovery.
      used.add(result.length);result.push(box);
    }
  }
  return result.sort((a,b)=>b.prob-a.prob).slice(0,MAX_SELECTED_VEHICLES);
}
