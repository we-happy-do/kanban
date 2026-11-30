import type { Actor,Id,Scope } from '../contracts';
import { listStatuses } from '../work-items/settings';
import { boardFilters,buildBoard,type BoardResult } from '../../ui/board/model';
import { allMatchingRows,defaultView,type Filters } from './queries';
export { canDrop } from '../../ui/board/model';

export async function queryBoard(actor:Actor,projectId:Id,scope:Scope,input:{filters:Filters;search?:string;swimlanes:boolean}):Promise<BoardResult> {
  const [statuses,items]=await Promise.all([
    listStatuses(actor,projectId),allMatchingRows(actor,projectId,scope,{config:{...defaultView,filters:boardFilters(input.filters),sort:[]},search:input.search}),
  ]);
  return buildBoard(statuses,items,input.swimlanes);
}
