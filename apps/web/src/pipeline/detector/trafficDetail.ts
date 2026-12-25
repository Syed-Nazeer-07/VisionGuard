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

/** A second, closer look at one side of the far field. Turns alternate, so
 * distant vehicles on both sides are seen at nearly twice the resolution. */
export function sweepCrop(width:number,height:number,turn:number):DetailCrop|null {
  if(!(width>=320&&height>=180&&Number.isFinite(width+height)))return null;
  const w=Math.round(width*.55),h=Math.round(height*.75);
  return {x:turn%2?width-w:0,y:0,width:w,height:h};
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
    } else if(box.prob>=.43 && !result.some(existing=>getIOU(existing,box)>.60)){
      // New detections must pass a stronger gate than track recovery.
      used.add(result.length);result.push(box);
    }
  }
  return result.sort((a,b)=>b.prob-a.prob).slice(0,MAX_SELECTED_VEHICLES);
}
