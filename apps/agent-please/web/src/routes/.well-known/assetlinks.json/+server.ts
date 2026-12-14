import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = () =>
  json(
    [
      {
        relation: [
          'delegate_permission/common.handle_all_urls',
          'delegate_permission/common.get_login_creds'
        ],
        target: {
          namespace: 'android_app',
          package_name: 'com.atmzaiinformationtechnologyltd.agentplease',
          sha256_cert_fingerprints: [
            '02:A3:2E:E3:07:9C:4F:11:49:CE:38:3B:E4:F4:12:C5:55:E2:48:44:A6:5B:0D:C3:E0:46:32:35:2D:EC:BB:E5',
            '5E:B9:B0:4A:5B:A4:69:BD:4B:47:44:3F:7B:EB:08:C7:95:55:1E:F6:9C:A9:32:97:DB:B0:46:F9:AC:70:4E:19',
            'EF:14:F2:54:7E:7C:B8:A0:75:B0:B1:C7:DA:FC:0B:FB:4C:A0:6A:4A:11:50:B4:AD:54:43:D2:A4:6D:F5:A3:9D',
            '3B:71:CB:33:C1:72:D5:BC:7E:0F:D0:FB:6B:FC:8E:BD:5F:5C:EE:54:58:F8:EF:FE:03:E0:18:21:33:9A:D4:EA',
            '6E:BF:56:07:79:E2:C0:11:43:EE:55:D7:F2:57:BB:D9:39:5E:F3:C7:B9:34:D5:7B:36:33:75:2D:04:5E:5F:9B'
          ]
        }
      }
    ],
    {
      headers: {
        'cache-control': 'public, max-age=3600'
      }
    }
  );