import {describe,it,expect} from 'vitest';
import {sweepCrop,fuseTrafficDetail,reviewCrops} from './trafficDetail';
import type {BoundingBox} from '../types';
const car=(x:number,y:number,w=25,h=20,prob=.8):BoundingBox=>({x,y,w,h,prob,classId:2,className:'car'});
describe('adaptive detail inference',()=>{
 it('alternates a closer look between the two sides of the far field',()=>{
  const left=sweepCrop(1280,720,0)!,right=sweepCrop(1280,720,1)!;
  expect(left.x).toBe(0);expect(right.x+right.width).toBe(1280);
  expect(left.width).toBeGreaterThan(right.x);
  expect(sweepCrop(1280,720,2)).toEqual(left);
  expect(sweepCrop(100,100,0)).toBeNull();
 });
 it('fuses overlapping boxes and includes confident new vehicles, but rejects crop edge artifacts',()=>{
  const crop={x:200,y:100,width:400,height:300};
  const boxes=fuseTrafficDetail([car(250,150),car(750,400)],[car(51,50),car(120,180),car(1,100),car(200,150,20,20,.30)],crop);
  expect(boxes).toHaveLength(3);
  expect(boxes.some(b=>b.x===750)).toBe(true);
  expect(boxes.some(b=>b.x===320)).toBe(true);
 });
});

it('covers the original image with overlapping, in-bounds inspection crops', () => {
  expect(reviewCrops(0, 0)).toEqual([]);
  const crops = reviewCrops(1281, 721);
  expect(crops).toHaveLength(4);
  expect(crops[0].width).toBeGreaterThan(crops[1].x);
  expect(crops[0].height).toBeGreaterThan(crops[2].y);
  expect(crops[3].x + crops[3].width).toBe(1281);
  expect(crops[3].y + crops[3].height).toBe(721);
});
