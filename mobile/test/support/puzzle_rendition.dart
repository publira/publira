/// @docImport 'hdr_rendition.dart';
library;

import 'dart:convert';
import 'dart:typed_data';

import 'package:publira/pictures/encoded_image.dart';
import 'package:publira/pictures/image_puzzle.dart';

/// `page.png` of `crates/image-codec/fixtures/puzzle/`, 150 by 97 pixels, for a
/// test on a device, which has no checkout to read it from.
/// `test/image_puzzle_test.dart` holds both it and [shuffledPage] to the files.
final Uint8List wholePage = base64.decode(
  'iVBORw0KGgoAAAANSUhEUgAAAJYAAABhCAIAAAC79M8UAAAC6ElEQVR42u3R1wIIBAAF0OMiUsoo'
  'KkR2MhMyssqqbCGhzJQtkkJCRkTC/1bP/cJ9O+8nGEAYyCAG8wJDGMqLDOMlXmY4r/AqIxjJKEbz'
  'Gq8zhrG8wZu8xTjGM4G3mcgk3mEyU5jKNKYzg5m8yyzeYzZzmMs85rOA91nIByxiMUv4kKUsYzkr'
  '+IiVrGI1a1jLx3zCOtazgY1s4lM+43M2s4WtbGM7O9jJLr5gN3vYy5fs4yv2c4CDfM03HOIwRzjK'
  'MY7zLSf4ju85ySlOc4aznOM8F/iBi1ziRy7zE1f4mV+4yjWu8ys3+I2b3OI2v3OHu9zjPn/wgIf8'
  'ySMe8xdP+JunPOP5f3f/7mWA/IuBMkgGywsyRIbKizJMXpKXZbi8Iq/KCBkpo2S0vCavyxgZK2/I'
  'm/KWjJPxMkHelokySd6RyTJFpso0mS4zZKa8K7PkPZktc2SuzJP5skDel4XygSySxbJEPpSlskyW'
  'ywr5SFbKKlkta2StfCyfyDpZLxtko2yST+Uz+Vw2yxbZKttku+yQnbJLvpDdskf2ypeyT76S/XJA'
  'DsrX8o0cksNyRI7KMTku38oJ+U6+l5NySk7LGTkr5+S8XJAf5KJckh/lsvwkV+Rn+UWuyjW5Lr/K'
  'DflNbsotuS2/yx25K/fkvvwhD+Sh/CmP5LH8JU/kb3kqz+R5C1vYwha2sIUtbGELW9jCFrawhS1s'
  'YQtb2MIWtrCFLWxhC1vYwha2sIUtbGELW9jCFrawhS1sYQtb2MIWtrCFLWxhC1vYwha2sIUtbGEL'
  'W9jCFrawhS1sYQtb2MIWtrCFLWxhC1vYwha2sIUtbGELW9jCFrawhS1sYQtb2MIWtrCFLWxhC1vY'
  'wha2sIUtbGELW9jCFrawhS1sYQtb2MIWtrCFLWxhC1vYwha2sIUtbGELW9jCFrawhS1sYQtb2MIW'
  'trCFLWxhC1vYwha2sIUtbGELW9jCFrawhS1sYQtb2MIWtrCF/yv8B/8d/HoXjz7bAAAAAElFTkSu'
  'QmCC',
);

/// `atlas.png` beside it: the same page as image-server delivers it to a tenant
/// that has its pages shuffled.
final shuffledPage = EncodedImage(
  base64.decode(
    'iVBORw0KGgoAAAANSUhEUgAAAPAAAADACAIAAAC1TXloAAAMXElEQVR42u3d65NlVXkG8IcXGBtQ'
    'bITRhmFgsRmgGW57gIGGGWCBKJ0IoYkih/txC3KGy8w7a2A4c99zP8BczsxAqquiqc0mmo4IWcGy'
    'bC0tl1zkoGjalMZOReN2W5IuP61YIm2lUhXnD4BUT8pKUz5PvZ927bPOPuv81l4f3g9L2qldkzbW'
    'prou7axPiw3p+MZ0YlM6lafYnA5sSdOt6fC2tLk9be9IuzvTsU4aHksnH0/jE2nfrtTsTof2pCN7'
    '01Y3zfelo/tTfyDtPZlWT6XTh1ZttWu0vVb9Op1ar2aDNjZqd5P2csVmHdqiulXHtmm1XQd26MhO'
    '7XQ0PKbTj2v6hLZ2abFbJ/do/14d7mq+T8f3azygg09q8ykdPbQaUHuitk9SP0+nTlYzXxunaPdU'
    '7RnFaTqUqJ6uYwu0OkMHztSRs7QzqOFsnV6o6TnaOleL83TyfO2/QIdTzRfp+IUaL9LBi7W5WEcv'
    '0YlLtW9I7WXavlz9Ep1aquYKbVyp3au0ZxVX69A1qh/WsWu1+ogOfFRHrtNOw9tb/ehtPt7uh+/w'
    'xZ1++i4/crcfa3p8yjcy7z/t++7xzXv9+Gd8/32+1fJhmR+43+sDvvegNw/59nI/scIPqs9X+knn'
    '01W+87CvHvFDq333UT/V9naNH13r4zo/vN4XG/z0Rj+yyY/lHpt9Y4v3W33fNt/c7sd3+P6dvoW3'
    'z2GAAIcDRwBHAnOA9wB9wFHA0cAxwHuB9wHHAu8H+oHjgA8AxwMnAHOBDwIfAgaAE4GTgHnAycB8'
    '4BTgVMAApwEJcDqwADgDOBM46+A3ShuyBrIWsg6yHrIBshGyCZJDNkO2QLZCtkG2Q3ZAdkI6kMcg'
    'j0OegOyC7IbsgeyFdCH7IPshByBPQp461JptzzMAORFyEmQe5GTIfMgpkFMhBnIaJIGcDlkAOQNy'
    'JuQsyCDkbMhCyDmQcyHnQc6HXABJIYsgF0IuglwMWQy5BHIpZAhyGeRyyBLIUsgVkCshV0Es5GrI'
    'NZAPQ66FfATyUch1kAbkVshtkNshd0DuhNwFuRvShHwKkkE+DbkHci/kM5D7IC3IMsj9kAcgD0Ie'
    'giyHrIAoZCXEQVZBHoY8AlkNeXTG8z/LQtAETdAETdAETdAETdAETdAETdAETdAETdAETdAETdD/'
    'R9CzT9Db12GQPwA7HHIE5EjIHMh7IH2QoyBHQ46BvBfyPsixkPdD+iHHQT4AOR5yAmQu5IOQD810'
    '/gmaoAmaoAmaoAmaoAmaoAmaoAmaoAmaoAmaoAmaoAmaoAmaoAmaoAmaoAmaoAmaoAmaoAmaoAma'
    'oAmaoAmaoAmaoAmaoAmaoAmaoAmaoAmaoAmaoAmaoAmaoAmaoAmaoAmaoAmaoAmaoAmaoAmaoAma'
    'oAmaoAmaoAmaoAmaoAmaoAn6EIp5d4WgCZqgCZohaIJmCJqgGYImaIImaIIm6D8KaDcOtxJuIdwv'
    '4T4LdzPcsXCvwuVwl8H9Bu5ZuHvg5sP9C9xeuGG4w+C+DrcK7ly4X8H9DdwtcP1wr8FtgVsC91u4'
    '5w6tOhE7Y7Ej2u2x2hbzrdFsiWFzbOYReZzOY8zjVB6rPE7mcSKPvTyGPI7n0edxLI9FHkfz2M1j'
    'J495Htt51Dy28oMfb2yOfkvs2xqb2+L49ti/I7Z2xtCJA49FfTz2nohmV2zvjhN74uDemHfj5L6Y'
    '7o8dE62JQyamJg6aaEwcMLHfxD4TYeK0idHEKRMrEydNnDCxZ2IwcdxEb+KYiYWJoyZ2zcFxchPb'
    'JqqJLRObJjZMHDFxeKbjVxaVLSprK1tVNq+sqWyobPP/63o7s2uy0bVZXJcNr8+KDdn0xmxkUzaW'
    'Z8izRXmW5dmBPHs5z97MszPz7JY86+TZ1/Ls13k2L8+uz7MNefZ8nv08z/rz7Oo8c3n2TJ79KM+O'
    '3JT9+8bsqxuy7vps2brsmrXZvDXZb9vZ9x/NvrA62/RI1ng4W7QqO9plv1yZfUOzp1Zky5dn1wlX'
    '/P/WKJnpwZjDkD+D/DnkY5DrITdA/gJyI2QEchPkLyEfh3wCcjPkk5BbZnyQ5qz7v2bXDk/QBE3Q'
    'BE3QBE3QBE3QBE3QBE3QBE3QBE3QBE3QsxA0O4Xvss4cF9g7vw8JmqAJmqAJmqAJmqAJmiFogiZo'
    'giZogiZogiZogiZogiZohqAJmqAJmqAJmqAJmqAJmqAJmqAZgiZogiZogiZogiZogiZogiZogiZo'
    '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'
    'BE3QBP1uB/0/4fnPfUb8fB0AAAAASUVORK5CYII=',
  ),
  puzzle: ImagePuzzle.parse(
    'v1;w=150;h=97;tile=32;bleed=8;columns=5;slots=4,19,8,16,5,13,14,18,17,0,11,2,10,12,1,6,15,7,3,9',
  ),
);

/// [pqRendition] as image-server delivers it to such a tenant: an atlas with the
/// same range, which `publira-image-codec` made in the layout the contract calls
/// "whole tiles".
final shuffledPqRendition = EncodedImage(
  base64.decode(
    'AAAAHGZ0eXBhdmlmAAAAAG1pZjFhdmlmbWlhZgAAAOptZXRhAAAAAAAAACFoZGxyAAAAAAAAAABw'
    'aWN0AAAAAAAAAAAAAAAAAAAAACJpbG9jAAAAAERAAAEAAQAAAAABDgABAAAAAAAAA3UAAAAjaWlu'
    'ZgAAAAAAAQAAABVpbmZlAgAAAAABAABhdjAxAAAAAA5waXRtAAAAAAABAAAAamlwcnAAAABLaXBj'
    'bwAAAAxhdjFDgUBiAAAAABNjb2xybmNseAAJABAACYAAAAAUaXNwZQAAAAAAAACAAAAAwAAAABBw'
    'aXhpAAAAAAMMDAwAAAAXaXBtYQAAAAAAAAABAAEEgQIDBAAAA31tZGF0EgAKCVgZ/9+xoSIBMTLl'
    'BkQYABBBBEDZikN87fY6dsFhCuXKLjWSvmqwF5BUtCXGBdtG+Qvji9ltHobovGg0K+7LC+gug3Tx'
    'J6yEjm5Nm+vxILuPciDp1kAn7bFzCFrfHGVApcIBaV2eFdWDaWtp5d6wyvUqq3lVuLV49e+/+oyZ'
    'hX4txMKxXTWHZj7HmdnlluA7jaDCEeproodhw9pHp1+S/QXziDVaCLN/RWLFZHuuXMil84zEnhbV'
    'd7A2WJ89p7kR5qJaOv+G7ayX5T4bT5JBtQw7kwl7AzWIzSp8h2D4x6fxfZSwxtE2Il01smCiAZqH'
    'dBU8ayTHzm/ncwgTH8k9X5b7stcOxDmBDcWqsUt89uyIzJd5fwh4rptheYixejRLvQdzMeaz/k6z'
    'yhKUu8A4DV7azFSBEInryb4beHNKnW6BCe+jtsYCroSk73LCaW+8zBfjkVO30iK93Q2/UN7sTifz'
    'rJ5KPjxSrwza0KvhaowNn2gUOeJGU0SjyLi20cXB5NKP2iVWXx2/FHwytI6sAlJpD4brpylc+gCr'
    '7t8aZGQ6dpNaOP4T6Rf95yQH32YyhWQmRdcOsonpdbLBeL5VX6fSiXvXDy+nvgdyzSJyrY9QbJzR'
    'ic3ybC+ZPk6p6zff8XeozTUVlKehlA+s2fCbqT5Zamo979KgRhPgQxAgqBPSbNIDt1YBEYoU5oX8'
    'MZDotXU7XjLmIfsMn3YBHstXFi7El8OEXZdxEyv/+HqNDQ/9iZRFCDtzYWEyf0KXuHxVsg/4Qb8a'
    'CeXDAXcIIasFFzPAMLBCqP2tbmxx6ipAr4VUgC5ALLctkDnsTEyZXMihrfNrnldjXauc0YLXJAod'
    '3uR3YhPeALM/Gf7SFeUY3M+d7hZ3agcJlpSgcLuRvrYlQe2oemizZaaVCtiYE5/l54yNaSIoOb2q'
    'ZMrU4ljYq0CORbHmS7TEwdYLpoIqXnbe8HixkKkUza9fZyA/M8AIx3degaLg4GTqNyCshOaMnCvQ'
    'IfoxbQSotCJlFN/RxkgXJhEZtL48eoWYkmBGxAK8hAVGI0PyN6dQkXefAniGqFJMgscTgLwFXEcH'
    'qackYOzdco1ODcA/Qikrjnhx4BEQ2u9znfoHjNJZCHwLg8xyX2gUorrSH98kJasN9IZU+CT3Hhhe'
    'JbvE6yVFOqV0D//PZDcY',
  ),
  puzzle: ImagePuzzle.parse(
    'v1;w=64;h=96;tile=16;bleed=8;columns=4;slots=5,18,22,11,14,20,21,19,13,12,23,2,17,1,8,9,3,7,15,10,16,0,4,6',
  ),
);
