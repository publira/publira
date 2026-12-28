import 'dart:convert';
import 'dart:typed_data';

/// The HDR rendition of an upload in PQ, as image-processor makes it: an AVIF of
/// 64 by 96 pixels with 12 bits a channel, in the primaries of BT.2020.
///
/// It is six patches of 32 by 32 pixels, in cd/m², where SDR white is 203:
///
/// | | |
/// | --- | --- |
/// | SDR white | A gray of 43.7 |
/// | White of 1000 | Red of 203 |
/// | Red of 1000 on 100 | Green of 203 |
final Uint8List pqRendition = base64.decode(
  'AAAAHGZ0eXBhdmlmAAAAAG1pZjFhdmlmbWlhZgAAAOptZXRhAAAAAAAAACFoZGxyAAAAAAAAAA'
  'BwaWN0AAAAAAAAAAAAAAAAAAAAACJpbG9jAAAAAERAAAEAAQAAAAABDgABAAAAAAAAADwAAAAj'
  'aWluZgAAAAAAAQAAABVpbmZlAgAAAAABAABhdjAxAAAAAA5waXRtAAAAAAABAAAAamlwcnAAAA'
  'BLaXBjbwAAAAxhdjFDgUBsAAAAABNjb2xybmNseAAJABAACYAAAAAUaXNwZQAAAAAAAABAAAAA'
  'YAAAABBwaXhpAAAAAAMMDAwAAAAXaXBtYQAAAAAAAAABAAEEgQIDBAAAAERtZGF0EgAKClgVv7'
  '7GhIgE8IAyLBMgBJJJIgC0g1zi2Qx+vDj2eW+UbsY2XNwUygE0sz3q4iLpdpYU10afvVJg',
);

/// An HDR rendition of 16 by 16 pixels, all of them white of 1000 cd/m² at half
/// the opacity.
final Uint8List translucentPqRendition = base64.decode(
  'AAAAHGZ0eXBhdmlmAAAAAG1pZjFhdmlmbWlhZgAAAYRtZXRhAAAAAAAAACFoZGxyAAAAAAAAAA'
  'BwaWN0AAAAAAAAAAAAAAAAAAAAADRpbG9jAAAAAERAAAIAAQAAAAABqAABAAAAAAAAABsAAgAA'
  'AAABwwABAAAAAAAAABIAAAA4aWluZgAAAAAAAgAAABVpbmZlAgAAAAABAABhdjAxAAAAABVpbm'
  'ZlAgAAAAACAABhdjAxAAAAAA5waXRtAAAAAAABAAAAw2lwcnAAAACdaXBjbwAAAAxhdjFDgUBs'
  'AAAAABNjb2xybmNseAAJABAACYAAAAAUaXNwZQAAAAAAAAAQAAAAEAAAABBwaXhpAAAAAAMMDA'
  'wAAAAMYXYxQ4FAfAAAAAAOcGl4aQAAAAABDAAAADhhdXhDAAAAAHVybjptcGVnOm1wZWdCOmNp'
  'Y3A6c3lzdGVtczphdXhpbGlhcnk6YWxwaGEAAAAAHmlwbWEAAAAAAAAAAgABBIECAwQAAgSFAw'
  'aHAAAAGmlyZWYAAAAAAAAADmF1eGwAAgABAAEAAAA1bWRhdBIACglYDP/Y0JEAnhAyDBZACSSS'
  'RAAAeJcEkBIACgVYDP/Y6jIHFkAkkQAVIA==',
);
