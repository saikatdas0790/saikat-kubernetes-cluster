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
            '02:A3:2E:E3:07:9C:4F:11:49:CE:38:3B:E4:F4:12:C5:55:E2:48:44:A6:5B:0D:C3:E0:46:32:35:2D:EC:BB:E5'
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