// Adapted from @lynx-js/create-lynxtron 0.0.35 (Apache-2.0).
import '@lynx-js/web-core/client';
import { setupSymmetricHost } from '@lynx-js/lynxtron/web-host';
import { createHostController } from '../../shared/host-controller';

const controller=createHostController({cefReady:false,preview:true});
const lynxView=document.createElement('lynx-view');
lynxView.id='root-view';
lynxView.style.width='100%';
lynxView.style.height='100%';
setupSymmetricHost(lynxView,{
  bridge:{
    call:(method:unknown,params:unknown)=>controller.handle(method,params),
  },
});
lynxView.setAttribute('url','./main.web.bundle');
document.body.appendChild(lynxView);
